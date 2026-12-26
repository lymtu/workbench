package desktop

import (
	"reflect"
	"testing"

	"workbench/internal/store"
	"workbench/internal/workspace"
)

func TestWorkspacePreferences(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	selected := t.TempDir()
	open := func() (*store.Store, *WorkspaceService) {
		t.Helper()
		db, err := store.Open(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		return db, New(
			workspace.New(db),
			func() (string, error) { return selected, nil },
			&QuitGuard{},
			nil,
			Notifications{},
		)
	}
	db, s := open()
	add := func() string {
		t.Helper()
		w, err := s.Add(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return w.ID
	}
	first := add()
	selected = t.TempDir()
	second := add()
	checkConfig := func(id string, want Config) {
		t.Helper()
		if got, err := s.Config(ctx, id); err != nil || got != want {
			t.Fatalf("config %+v, %v", got, err)
		}
	}
	checkLayout := func(want Layout) {
		t.Helper()
		if got, err := s.Layout(ctx); err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("layout %+v, %v", got, err)
		}
	}
	checkLayout(Layout{SidebarWidth: 260, IsSidebarOpen: true, Views: []store.View{}})
	saved, err := s.SaveConfig(ctx, first, Config{Shell: "/bin/sh"})
	if err != nil || saved != (Config{Version: 1, Shell: "/bin/sh"}) {
		t.Fatalf("saved %+v, %v", saved, err)
	}
	layout := Layout{Selected: first, SidebarWidth: 320, Views: []store.View{
		{ID: first, IsExpanded: true, Active: "shell", Tabs: []store.Tab{
			{Target: "shell", IsPinned: true, ScrollTop: 120},
			{Target: "workspace", ScrollTop: 24},
		}},
		{ID: second, Active: "workspace", Tabs: []store.Tab{{Target: "workspace"}}},
	}}
	if err := s.SaveLayout(ctx, layout); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	_, s = open()
	checkConfig(first, saved)
	checkConfig(second, Config{})
	checkLayout(layout)
	selected = t.TempDir()
	if _, err := s.Relocate(ctx, first); err != nil {
		t.Fatal(err)
	}
	checkConfig(first, saved)
	checkLayout(layout)
	if err := s.Remove(ctx, first, []string{}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Config(ctx, first); err == nil {
		t.Fatal("removed config remains accessible")
	}
	if _, err := s.SaveConfig(ctx, first, saved); err == nil {
		t.Fatal("saved stale config after removal")
	}
	if err := s.SaveLayout(ctx, layout); err == nil {
		t.Fatal("saved stale layout after removal")
	}
	checkConfig(add(), Config{})
	checkLayout(Layout{SidebarWidth: 320, Views: layout.Views[1:]})
}
