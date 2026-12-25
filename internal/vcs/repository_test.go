package vcs

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func fixture(t *testing.T) Repository {
	t.Helper()
	for _, key := range []string{"HOME", "XDG_CONFIG_HOME"} {
		t.Setenv(key, t.TempDir())
	}
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(key, "GIT_") || strings.HasPrefix(key, "JJ_") {
			t.Setenv(key, "")
			if err := os.Unsetenv(key); err != nil {
				t.Fatal(err)
			}
		}
	}
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("JJ_USER", "Test")
	t.Setenv("JJ_EMAIL", "test@example.invalid")
	r := Repository{Root: t.TempDir(), Tool: "git"}
	r.command(t, "init", "-b", "main")
	r.command(t, "config", "user.name", "Tester")
	r.command(t, "config", "user.email", "test@example.invalid")
	return r
}

// 临时仓库的命令参数按一条命令一行排列，便于对照 CLI 复现提交图。
func (r Repository) command(t *testing.T, args ...string) string {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), r.Tool, args...)
	cmd.Dir = r.Root
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf(
			"%v %v %s",
			args,
			err,
			out,
		)
	}
	return strings.TrimSpace(string(out))
}

func (r Repository) write(t *testing.T, name, data string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(r.Root, name), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}

func (r Repository) history(t *testing.T, all bool) []Row {
	t.Helper()
	h, err := r.History(t.Context(), all)
	if err != nil {
		t.Fatal(err)
	}
	return h.Rows
}

func (r Repository) files(t *testing.T, id string) []File {
	t.Helper()
	files, err := r.Files(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func (r Repository) patch(t *testing.T, id string, f File) Patch {
	t.Helper()
	p, err := r.Patch(t.Context(), id, f)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestDetect(t *testing.T) {
	r := fixture(t)
	child := filepath.Join(r.Root, "child")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{child, filepath.Dir(r.Root), t.TempDir()} {
		if tools, err := Detect(path); err != nil || tools != (Tools{}) {
			t.Fatal(tools, err)
		}
		if _, err := (Repository{Root: path, Tool: "git"}).History(t.Context(), false); err == nil {
			t.Fatal("accepted non-root")
		}
	}
	r.command(t, "commit", "--allow-empty", "-m", "initial")
	worktree := filepath.Join(t.TempDir(), "linked")
	r.command(t, "worktree", "add", "--detach", worktree)
	linked := Repository{Root: worktree, Tool: "git"}
	t.Setenv("GIT_DIR", filepath.Join(r.Root, ".git"))
	t.Setenv("GIT_WORK_TREE", r.Root)
	if rows := linked.history(t, false); rows[0].Commit.Refs != "(detached)" {
		t.Fatal(rows)
	}
	t.Setenv("PATH", t.TempDir())
	if _, err := r.History(t.Context(), false); !errors.Is(err, exec.ErrNotFound) {
		t.Fatal(err)
	}
}

func TestHistoryRejectsWrongRootAndCancellation(t *testing.T) {
	r := fixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := r.History(ctx, false); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	r.command(t, "config", "core.worktree", t.TempDir())
	if _, err := r.History(t.Context(), false); err == nil {
		t.Fatal("wrong root")
	}
}

func TestGitWorking(t *testing.T) {
	r := fixture(t)
	for _, all := range []bool{false, true} {
		rows := r.history(t, all)
		if len(rows) != 1 || !rows[0].Commit.IsWorking || rows[0].Commit.ID != workingID {
			t.Fatal(rows)
		}
	}
	path := "-n 中文\t\n*.txt"
	r.write(t, path, "hello\n")
	r.command(t, "add", "--", path)
	r.write(t, path, "hello again\n")
	r.write(t, "-", "single\n")
	r.write(t, ":(glob)*", "literal\n")
	files := r.files(t, workingID)
	if len(files) != 4 {
		t.Fatal(files)
	}
	for _, f := range files {
		p := r.patch(t, workingID, f)
		want := map[string]string{"staged": "+hello\n", "unstaged": "+hello again", "untracked": "+single"}[f.Stage]
		if f.Path == ":(glob)*" {
			want = "+literal"
		}
		if want == "" || !strings.Contains(p.Text, want) {
			t.Fatal(f, p)
		}
	}
	for _, id := range []string{"HEAD", "--help", "@", "HEAD~1", strings.Repeat("f", 39), "working\x00"} {
		if _, err := r.Files(t.Context(), id); err == nil {
			t.Fatal(id)
		}
	}
	for _, name := range []string{"../secret", ".git/config", "fake", "/etc/hosts", "..", "."} {
		f := File{Path: name, Stage: "untracked", Status: "?"}
		if _, err := r.Patch(t.Context(), workingID, f); err == nil {
			t.Fatal(name)
		}
	}
}

func TestGitMergeAndRename(t *testing.T) {
	r := fixture(t)
	r.write(t, "old", "original\n")
	r.command(t, "add", "old")
	r.command(t, "commit", "-m", "first")
	root := r.command(t, "rev-parse", "HEAD")
	if p := r.patch(t, root, r.files(t, root)[0]); !strings.Contains(p.Text, "+original") {
		t.Fatal(p)
	}
	r.command(t, "switch", "-c", "feature")
	r.command(t, "mv", "--", "old", "-new")
	rename := r.files(t, workingID)[0]
	if rename.OldPath != "old" || rename.Path != "-new" || rename.Status != "R" {
		t.Fatal(rename)
	}
	if p := r.patch(t, workingID, rename); !strings.Contains(p.Text, "rename from old") {
		t.Fatal(p)
	}
	r.command(t, "commit", "-m", root)
	r.command(t, "switch", "main")
	r.command(t, "commit", "--allow-empty", "-m", "parallel")
	if len(r.history(t, false)) != 3 || len(r.history(t, true)) <= 3 {
		t.Fatal("wrong history scope")
	}
	r.command(t, "merge", "--no-ff", "feature", "-m", "joined")
	rows := r.history(t, false)
	node := rows[1].Commit
	if len(node.Parents) != 2 || node.Title != "joined" || !strings.Contains(node.Refs, "main") {
		t.Fatal(node)
	}
	if rows[2].Commit != nil || !strings.Contains(rows[2].Graph, "\\") {
		t.Fatal(rows)
	}
	if rows[3].Commit.Title != root || rows[3].Commit.ID == root {
		t.Fatal(rows[3])
	}
	files := r.files(t, node.ID)
	if len(files) != 1 || files[0].Path != "-new" || files[0].OldPath != "old" {
		t.Fatal(files)
	}
	if p := r.patch(t, node.ID, files[0]); !strings.Contains(p.Text, "rename to -new") {
		t.Fatal(p)
	}
}

func TestGitConflict(t *testing.T) {
	r := fixture(t)
	r.write(t, "f", "base\n")
	r.command(t, "add", "f")
	r.command(t, "commit", "-m", "base")
	r.command(t, "switch", "-c", "feature")
	r.write(t, "f", "theirs\n")
	r.command(t, "commit", "-am", "theirs")
	r.command(t, "switch", "main")
	r.write(t, "f", "ours\n")
	r.command(t, "commit", "-am", "ours")
	cmd := exec.CommandContext(
		t.Context(),
		"git",
		"merge",
		"feature",
	)
	cmd.Dir = r.Root
	if err := cmd.Run(); err == nil {
		t.Fatal("expected conflict")
	}
	f := r.files(t, workingID)[0]
	if f.Stage != "conflict" {
		t.Fatal(f)
	}
	if p := r.patch(t, workingID, f); !strings.Contains(p.Text, "+theirs") {
		t.Fatal(p)
	}
}

func TestPatchLimits(t *testing.T) {
	r := fixture(t)
	r.write(t, "binary", "a\x00z")
	r.write(t, "large", strings.Repeat("x", maxPatch+1))
	if err := os.Symlink("/etc/hosts", filepath.Join(r.Root, "link")); err != nil {
		t.Fatal(err)
	}
	files := r.files(t, workingID)
	if len(files) != 3 {
		t.Fatal(files)
	}
	for _, f := range files {
		if p := r.patch(t, workingID, f); p.Text != "" || p.Reason == "" {
			t.Fatal(f, p.Reason)
		}
	}
}

func TestJJHistory(t *testing.T) {
	if _, err := exec.LookPath("jj"); err != nil {
		t.Skip(err)
	}
	r := fixture(t)
	r.Tool = "jj"
	r.command(t, "git", "init", "--colocate")
	if tools, err := Detect(r.Root); err != nil || !tools.JJ || !tools.Git {
		t.Fatal(tools, err)
	}
	r.write(t, "old", "first\n")
	r.command(t, "commit", "-m", "base")
	r.command(t, "bookmark", "create", "base-ref", "-r", "@-")
	r.command(t, "describe", "-m", "middle")
	r.command(t, "new", "-m", "left")
	r.command(t, "new", "base-ref", "-m", "right")
	r.command(t, "config", "set", "--repo", "revsets.log", `:: ~ description(exact:"middle\n")`)
	r.command(t, "config", "set", "--repo", "ui.log-word-wrap", "true")
	path := "-中文 \t\n*|all()\"\\\u00a0"
	if err := os.Rename(filepath.Join(r.Root, "old"), filepath.Join(r.Root, path)); err != nil {
		t.Fatal(err)
	}
	rows := r.history(t, false)
	var current *Commit
	var omitted, hasBookmark bool
	for _, row := range rows {
		c := row.Commit
		if c == nil {
			omitted = omitted || strings.Contains(row.Graph, "elided")
			continue
		}
		if c.Title == "middle" || c.ChangeID == "" {
			t.Fatal(c)
		}
		if c.IsWorking {
			current = c
		}
		hasBookmark = hasBookmark || strings.Contains(c.Refs, "base-ref")
	}
	if current == nil || !omitted || !hasBookmark {
		t.Fatal(rows)
	}
	full := r.history(t, true)
	if !slices.ContainsFunc(full, func(row Row) bool { return row.Commit != nil && row.Commit.Title == "middle" }) {
		t.Fatal(full)
	}
	r.write(t, path, "unrelated later edit\n")
	files := r.files(t, current.ID)
	if len(files) != 1 || files[0].Path != path || files[0].OldPath != "old" {
		t.Fatal(files)
	}
	if p := r.patch(t, current.ID, files[0]); !strings.Contains(p.Text, "rename from old") {
		t.Fatal(p)
	}
	if rows := r.history(t, false); slices.ContainsFunc(rows, func(row Row) bool {
		return row.Commit != nil && row.Commit.ID == current.ID
	}) {
		t.Fatal("working copy did not refresh")
	}
}

func TestGitStalePathsAndDiffConfiguration(t *testing.T) {
	r := fixture(t)
	r.write(t, ".gitattributes", "*.txt diff=sample\n")
	r.write(t, "a.txt", "one\n")
	r.command(t, "add", ".")
	r.command(t, "commit", "-m", "first")
	r.command(t, "config", "diff.sample.textconv", "false")
	r.command(t, "config", "diff.external", "false")
	r.write(t, "a.txt", "two\n")
	f := r.files(t, workingID)[0]
	if p := r.patch(t, workingID, f); !strings.Contains(p.Text, "+two") {
		t.Fatal(p)
	}
	blob := r.command(t, "rev-parse", "HEAD:a.txt")
	if _, err := r.Files(t.Context(), blob); err == nil {
		t.Fatal("accepted blob as commit")
	}
	r.command(t, "add", "a.txt")
	if _, err := r.Patch(t.Context(), workingID, f); err == nil {
		t.Fatal("accepted stale stage")
	}
}

func TestHistoryTruncation(t *testing.T) {
	row := "* \x00" + strings.Repeat("a", 40) + "\x00\x00main\x00time\x00name\x00title\n|/\n"
	var h History
	if err := h.readGraph(strings.Repeat(row, maxCommits+1), "git"); err != nil {
		t.Fatal(err)
	}
	if !h.IsTruncated || len(h.Rows) != 2*maxCommits || h.Rows[len(h.Rows)-1].Graph != "|/" {
		t.Fatal(len(h.Rows))
	}
}

func TestRejectInvalidData(t *testing.T) {
	if _, err := parseGitFiles("A\x00../out\x00", false); err == nil {
		t.Fatal("accepted relative escape")
	}
	if _, err := parseGitFiles("?? bad\xff\x00", true); err == nil {
		t.Fatal("accepted invalid encoding")
	}
	if _, err := parseJJFiles("not json"); err == nil {
		t.Fatal("accepted invalid record")
	}
	if _, err := parseCommit("bad record", "git"); err == nil {
		t.Fatal("accepted bad commit")
	}
}

func TestJJEmptyAndMissingCommit(t *testing.T) {
	if _, err := exec.LookPath("jj"); err != nil {
		t.Skip(err)
	}
	r := fixture(t)
	r.Tool = "jj"
	r.command(t, "git", "init", "--colocate")
	empty := r.history(t, false)[0].Commit.ID
	r.write(t, "pending", "later\n")
	if files := r.files(t, empty); len(files) != 0 {
		t.Fatal(files)
	}
	missing := strings.Repeat("f", 40)
	if _, err := r.Files(t.Context(), missing); err == nil {
		t.Error("accepted missing commit")
	}
	current := r.command(t, "--ignore-working-copy", "log", "-G", "-r", "@", "-T", "commit_id")
	if current != empty {
		t.Fatal("details triggered a snapshot")
	}
	next := r.history(t, false)[0].Commit.ID
	if next == empty {
		t.Fatal("history did not refresh")
	}
	if files := r.files(t, empty); len(files) != 0 {
		t.Fatal(files)
	}
	if files := r.files(t, next); len(files) != 1 || files[0].Path != "pending" {
		t.Fatal(files)
	}
}

func TestStderrLimit(t *testing.T) {
	r := fixture(t)
	bin := t.TempDir()
	script := []byte("#!/bin/sh\nprintf '%09000d' 0 >&2\n")
	if err := os.WriteFile(filepath.Join(bin, "git"), script, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin)
	args := []string{"diff"}
	_, err := r.output(t.Context(), maxPatch, args)
	if err == nil || !strings.Contains(err.Error(), "8 KiB") {
		t.Fatal(err)
	}
}
