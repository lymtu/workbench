package desktop

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"

	"workbench/internal/store"
)

func TestTraySnapshot(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	first, second := h.add(t), h.add(t)
	before, err := h.TraySnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(before.Workspaces) != 2 || before.Workspaces[0].ID != first.ID || before.Workspaces[1].ID != second.ID {
		t.Fatalf("wrong order: %+v", before)
	}
	cfg, err := h.SaveServices(ctx, first.ID, store.Services{
		Services: []store.Service{{
			Command: "sleep 1",
			Shell:   "/bin/sh",
			Environment: store.Environment{
				Variables: []store.Variable{{Name: "TOKEN", Value: "private-value"}},
			},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	id := cfg.Services[0].ID
	cfg.Groups = []store.Group{{Name: "group", ServiceIDs: []string{id}}}
	if _, err = h.SaveServices(ctx, first.ID, cfg); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(second.Path, second.Path+"-moved"); err != nil {
		t.Fatal(err)
	}
	after, err := h.TraySnapshot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if after.Version <= before.Version || len(after.Workspaces) != 2 || after.Workspaces[1].Available {
		t.Fatalf("stale summary: %+v", after)
	}
	row := after.Workspaces[0]
	if len(row.Services) != 1 || row.Services[0] != (TrayService{ID: id, Command: "sleep 1"}) {
		t.Fatalf("wrong services: %+v", row)
	}
	if len(row.Groups) != 1 || row.Groups[0].Name != "group" || row.Groups[0].ServiceIDs[0] != id {
		t.Fatalf("wrong groups: %+v", row.Groups)
	}
	data, err := json.Marshal(after)
	if err != nil {
		t.Fatal(err)
	}
	for _, excluded := range []string{first.Path, "/bin/sh", "private-value", "environment"} {
		if strings.Contains(string(data), excluded) {
			t.Fatalf("unexpected %s in summary", excluded)
		}
	}
	if err := h.Remove(ctx, first.ID, nil); err != nil {
		t.Fatal(err)
	}
	current, err := h.TraySnapshot(ctx)
	if err != nil || len(current.Workspaces) != 1 || current.Workspaces[0].ID != second.ID {
		t.Fatalf("removed workspace: %+v, %v", current, err)
	}
}

func TestFlushRequiresMainWindow(t *testing.T) {
	requests := make(chan string, 1)
	s := New(nil, nil, NewQuitGuard(func(id string) { requests <- id }, func(string) {}, func() {}), nil, Notifications{
		Windows: &Windows{Main: &application.WebviewWindow{}, Panel: &application.WebviewWindow{}},
	})
	mainCtx := context.WithValue(t.Context(), application.WindowKey, s.windows.Main)
	panelCtx := context.WithValue(t.Context(), application.WindowKey, s.windows.Panel)
	if err := s.Ready(panelCtx); err == nil || s.guard.ready() {
		t.Fatal("panel claimed editor")
	}
	if err := s.Ready(mainCtx); err != nil {
		t.Fatal(err)
	}
	if s.guard.ShouldQuit() {
		t.Fatal("quit skipped flush")
	}
	id := <-requests
	if ok, err := s.FinishFlush(panelCtx, id, true); ok || err == nil {
		t.Fatal("panel confirmed flush")
	}
	if ok, err := s.FinishFlush(mainCtx, id, true); !ok || err != nil {
		t.Fatal("main lost request")
	}
}
