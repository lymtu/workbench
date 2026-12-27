package desktop

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"workbench/internal/store"
	"workbench/internal/workspace"
)

func TestChooseFile(t *testing.T) {
	selected := "/tmp/临时 项目/.env"
	var dialogErr error
	s := New(
		nil,
		nil,
		nil,
		nil,
		Options{ChooseFile: func() (string, error) { return selected, dialogErr }},
	)
	if path, err := s.ChooseFile(); path != selected || err != nil {
		t.Fatalf("selection = %q, %v", path, err)
	}
	selected = ""
	if path, err := s.ChooseFile(); path != "" || err != nil {
		t.Fatalf("cancellation = %q, %v", path, err)
	}
	dialogErr = errors.New("dialog unavailable")
	if path, err := s.ChooseFile(); path != "" || !errors.Is(err, dialogErr) {
		t.Fatalf("failure = %q, %v", path, err)
	}
}

func TestWorkspaceService(t *testing.T) {
	ctx := t.Context()
	dir := filepath.Join(t.TempDir(), "数据 ?#")
	project := filepath.Join(t.TempDir(), "普通 项目")
	if err := os.Mkdir(project, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "日志"), []byte("原文"), 0600); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(t.TempDir(), "别名")
	if err := os.Symlink(project, alias); err != nil {
		t.Fatal(err)
	}
	selected := alias
	var dialogErr error
	open := func() (*store.Store, *WorkspaceService) {
		db, err := store.Open(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		service := New(
			workspace.New(db),
			func() (string, error) { return selected, dialogErr },
			&QuitGuard{},
			nil,
			Options{},
		)
		return db, service
	}
	db, s := open()
	defer db.Close()
	first, err := s.Add(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID == "" || first.Name != "普通 项目" || !first.IsAvailable {
		t.Fatalf("unexpected workspace %+v", first)
	}
	selected = project
	again, err := s.Add(ctx)
	if err != nil || *again != *first {
		t.Fatalf("duplicate %+v, %v", again, err)
	}
	selected = t.TempDir()
	other, err := s.Add(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, s = open()
	defer db.Close()
	check := func(want ...Workspace) {
		t.Helper()
		got, err := s.List(ctx)
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("unexpected list %+v, %v", got, err)
		}
	}
	check(*first, *other)
	moved := filepath.Join(t.TempDir(), "新目录")
	if err := os.Rename(project, moved); err != nil {
		t.Fatal(err)
	}
	first.IsAvailable = false
	check(*first, *other)
	if _, err := s.Relocate(ctx, first.ID); err == nil {
		t.Fatal("accepted conflict")
	}
	selected = ""
	if result, err := s.Relocate(ctx, first.ID); err != nil || result != nil {
		t.Fatal("cancelled relocation")
	}
	if result, err := s.Add(ctx); err != nil || result != nil {
		t.Fatal("cancelled add")
	}
	dialogErr = errors.New("dialog failed")
	if _, err := s.Add(ctx); !errors.Is(err, dialogErr) {
		t.Fatalf("unexpected error %v", err)
	}
	dialogErr = nil
	for _, selected = range []string{alias, filepath.Join(moved, "日志"), "."} {
		if _, err := s.Add(ctx); err == nil {
			t.Fatalf("accepted %s", selected)
		}
	}
	check(*first, *other)
	selected = moved
	updated, err := s.Relocate(ctx, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != first.ID || updated.Name != "新目录" || !updated.IsAvailable {
		t.Fatalf("bad relocation %+v", updated)
	}
	check(*updated, *other)
	if err := s.Remove(ctx, first.ID, []string{}); err != nil {
		t.Fatal(err)
	}
	if err := s.Remove(ctx, first.ID, []string{}); err == nil {
		t.Fatal("removed twice")
	}
	if _, err := s.Relocate(ctx, first.ID); err == nil {
		t.Fatal("revived deleted entry")
	}
	check(*other)
	fresh, err := s.Add(ctx)
	if err != nil || fresh.ID == first.ID {
		t.Fatalf("re-add %+v, %v", fresh, err)
	}
	check(*other, *fresh)
	files, err := os.ReadDir(moved)
	if err != nil || len(files) != 1 {
		t.Fatalf("project changed %v, %v", files, err)
	}
	content, err := os.ReadFile(filepath.Join(moved, "日志"))
	if err != nil || string(content) != "原文" {
		t.Fatalf("project changed %s, %v", content, err)
	}
}
