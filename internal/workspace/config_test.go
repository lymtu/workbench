package workspace

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"workbench/internal/store"
)

func newTestWorkspace(t *testing.T) (*Registry, string) {
	t.Helper()
	db, err := store.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	r := New(db)
	w, err := r.Add(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return r, w.ID
}

func TestSaveConfig(t *testing.T) {
	ctx := t.Context()
	r, id := newTestWorkspace(t)
	dir := t.TempDir()
	file := filepath.Join(dir, "not executable")
	if err := os.WriteFile(file, []byte("text"), 0600); err != nil {
		t.Fatal(err)
	}
	current, err := r.SaveConfig(ctx, id, store.Config{Shell: "/bin/sh"})
	if err != nil {
		t.Fatal(err)
	}
	for _, shell := range []string{"sh", dir, file, filepath.Join(dir, "missing")} {
		if _, err := r.SaveConfig(ctx, id, store.Config{Version: current.Version, Shell: shell}); err == nil {
			t.Fatalf("accepted invalid shell %q", shell)
		}
	}
	if _, err := r.SaveConfig(ctx, id, store.Config{}); err == nil {
		t.Fatal("accepted obsolete version")
	}
	if got, err := r.Config(ctx, id); err != nil || got != current {
		t.Fatalf("failed write changed config %+v, %v", got, err)
	}
	current.Shell = ""
	next, err := r.SaveConfig(ctx, id, current)
	if err != nil || next != (store.Config{Version: 2}) {
		t.Fatalf("clear override %+v, %v", next, err)
	}
}

func TestSaveLayout(t *testing.T) {
	ctx := t.Context()
	r, id := newTestWorkspace(t)
	vcs := store.Tab{Target: "vcs", IsPinned: true}
	empty := store.View{ID: id, Tabs: []store.Tab{}}
	initial := store.Layout{Selected: id, SidebarWidth: 160, Views: []store.View{empty}}
	if err := r.SaveLayout(ctx, initial); err != nil {
		t.Fatal(err)
	}
	view := func(active string, tabs ...store.Tab) store.Layout {
		return store.Layout{SidebarWidth: 640, Views: []store.View{{ID: id, Active: active, Tabs: tabs}}}
	}
	pinned := view("vcs", vcs)
	if err := r.SaveLayout(ctx, pinned); err != nil {
		t.Fatal(err)
	}
	shell := store.Tab{Target: "shell"}
	for name, invalid := range map[string]store.Layout{
		"too narrow":        {SidebarWidth: 159, Views: []store.View{}},
		"too wide":          {SidebarWidth: 641, Views: []store.View{}},
		"no views":          {SidebarWidth: 260},
		"no tabs":           view(""),
		"unknown selection": {SidebarWidth: 260, Selected: "missing", Views: []store.View{}},
		"unknown view":      {SidebarWidth: 260, Views: []store.View{{ID: "missing", Tabs: []store.Tab{}}}},
		"duplicate view":    {SidebarWidth: 260, Views: []store.View{empty, empty}},
		"unknown target":    view("other", store.Tab{Target: "other"}),
		"duplicate tab":     view("shell", shell, store.Tab{Target: "shell", IsPinned: true}),
		"vcs preview":       view("vcs", store.Tab{Target: "vcs"}),
		"duplicate vcs":     view("vcs", vcs, vcs),
		"two previews":      view("shell", shell, store.Tab{Target: "workspace"}),
		"missing active":    view("workspace", shell),
		"negative scroll":   view("shell", store.Tab{Target: "shell", ScrollTop: -1}),
	} {
		t.Run(name, func(t *testing.T) {
			if err := r.SaveLayout(ctx, invalid); err == nil {
				t.Fatal("accepted invalid layout")
			}
			if got, err := r.Layout(ctx); err != nil || !reflect.DeepEqual(got, pinned) {
				t.Fatalf("failed write changed layout %+v, %v", got, err)
			}
		})
	}
}

func TestTerminalLayout(t *testing.T) {
	r, id := newTestWorkspace(t)
	ctx := t.Context()
	target := "terminal:dd66c584-298a-44ba-b955-ac39925f17fe"
	layout := func(target string, pinned bool) store.Layout {
		return store.Layout{SidebarWidth: 240, Views: []store.View{{
			ID: id, Active: target, Tabs: []store.Tab{{Target: target, IsPinned: pinned}},
		}}}
	}
	want := layout(target, true)
	if err := r.SaveLayout(ctx, want); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []store.Layout{
		layout(target, false),
		layout("terminal:invalid", true),
		layout("terminal:DD66C584-298A-44BA-B955-AC39925F17FE", true),
		layout("terminal:dd66c584-298a-54ba-b955-ac39925f17fe", true),
	} {
		if err := r.SaveLayout(ctx, invalid); err == nil {
			t.Fatalf("invalid terminal tab accepted %+v", invalid)
		}
	}
	if got, err := r.Layout(ctx); err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("layout %+v, %v", got, err)
	}
}

func TestSaveAppSettings(t *testing.T) {
	ctx := t.Context()
	r, _ := newTestWorkspace(t)
	file := filepath.Join(t.TempDir(), "script")
	if err := os.WriteFile(file, []byte("text"), 0600); err != nil {
		t.Fatal(err)
	}
	update := store.AppSettings{
		AppShell:  &store.Config{Shell: file},
		LogLimits: &store.LogLimits{Days: 4, MaxMB: 50},
	}
	if got, err := r.SaveAppSettings(ctx, update); err == nil || got != (store.AppSettings{}) {
		t.Fatalf("non-executable shell returned %+v, %v", got, err)
	}
	logs, err := r.SaveAppSettings(ctx, store.AppSettings{LogLimits: update.LogLimits})
	if err != nil || logs.AppShell != nil {
		t.Fatalf("log update returned %+v, %v", logs, err)
	}
	want := store.LogLimits{Version: 1, Days: 4, MaxMB: 50}
	if logs.LogLimits == nil || *logs.LogLimits != want {
		t.Fatalf("saved limits %+v", logs.LogLimits)
	}
	for _, cfg := range []store.Config{{Shell: "/bin/sh"}, {Version: 1}} {
		saved, err := r.SaveAppSettings(ctx, store.AppSettings{AppShell: &cfg})
		if err != nil || saved.LogLimits != nil {
			t.Fatalf("shell update returned %+v, %v", saved, err)
		}
		cfg.Version++
		if saved.AppShell == nil || *saved.AppShell != cfg {
			t.Fatalf("saved shell %+v, want %+v", saved.AppShell, cfg)
		}
		if got, err := r.AppShell(ctx); err != nil || got != cfg {
			t.Fatalf("read shell %+v, %v", got, err)
		}
	}
	if got, err := r.store.LogLimits(ctx); err != nil || got != want {
		t.Fatalf("limits after shell changes %+v, %v", got, err)
	}
}
