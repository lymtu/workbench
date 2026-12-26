package workspace

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"workbench/internal/store"
)

func TestVCSTools(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	open := func() *Registry {
		db, err := store.Open(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		return New(db)
	}
	r := open()
	project, err := r.Add(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	id := project.ID
	assertTools := func(id string, want VCSTools) {
		t.Helper()
		got, err := r.VCSTools(ctx, id)
		if err != nil || got != want {
			t.Fatalf("tools %+v, %v", got, err)
		}
	}
	assertTools(id, VCSTools{})
	if err := r.SetVCSTool(ctx, id, "git"); err == nil {
		t.Fatal("accepted missing git")
	}
	cmd := exec.CommandContext(ctx, "git", "init")
	cmd.Dir = project.Path
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("init git %s, %v", out, err)
	}
	assertTools(id, VCSTools{HasGit: true, Selected: "git"})
	// 只需标记即可检测共存，读取 Git 时不得调用 jj。
	if err := os.Mkdir(filepath.Join(project.Path, ".jj"), 0700); err != nil {
		t.Fatal(err)
	}
	both := VCSTools{HasGit: true, HasJJ: true, Selected: "jj"}
	assertTools(id, both)
	if _, err := r.Repository(ctx, id, "git"); err == nil {
		t.Fatal("accepted unselected tool")
	}
	if err := r.SetVCSTool(ctx, id, "git"); err != nil {
		t.Fatal(err)
	}
	if err := r.SetVCSTool(ctx, id, "other"); err == nil {
		t.Fatal("accepted invalid tool")
	}
	r = open()
	assertTools(id, VCSTools{HasGit: true, HasJJ: true, Selected: "git"})
	onlyJJ := t.TempDir()
	if err := os.Mkdir(filepath.Join(onlyJJ, ".jj"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Relocate(ctx, id, onlyJJ); err != nil {
		t.Fatal(err)
	}
	assertTools(id, VCSTools{HasJJ: true, Selected: "jj"})
	if _, err := r.Relocate(ctx, id, project.Path); err != nil {
		t.Fatal(err)
	}
	repo, err := r.Repository(ctx, id, "git")
	if err != nil {
		t.Fatal(err)
	}
	history, err := repo.History(ctx, false)
	if err != nil || len(history.Rows) != 1 {
		t.Fatalf("empty git %+v, %v", history, err)
	}
	if err := r.Remove(ctx, id); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Repository(ctx, id, "git"); err == nil {
		t.Fatal("removed reference accepted")
	}
	again, err := r.Add(ctx, project.Path)
	if err != nil {
		t.Fatal(err)
	}
	assertTools(again.ID, both)
}
