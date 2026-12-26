package desktop

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"workbench/internal/service"
	"workbench/internal/store"
)

func TestSharedGroups(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	h := newHarness(t)
	id := h.add(t).ID
	save := func(c store.Services) store.Services {
		t.Helper()
		cfg, err := h.SaveServices(ctx, id, c)
		if err != nil {
			t.Fatal(err)
		}
		return cfg
	}
	svc := store.Service{Command: "read value", Shell: "/bin/sh"}
	cfg := save(store.Services{Services: []store.Service{svc, svc, svc}})
	shared, api, db := cfg.Services[0].ID, cfg.Services[1].ID, cfg.Services[2].ID
	cfg.Groups = []store.Group{
		{Name: "a", ServiceIDs: []string{shared, api}},
		{Name: "b", ServiceIDs: []string{shared, db}},
	}
	cfg = save(cfg)
	a, b := cfg.Groups[0].ID, cfg.Groups[1].ID
	if _, err := h.StartGroup(ctx, h.add(t).ID, a); err == nil {
		t.Fatal("foreign group started")
	}
	check := func(results []service.MemberResult, err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range results {
			if r.Error != "" {
				t.Fatal(r)
			}
		}
	}
	running := func(ids ...string) map[string]string {
		t.Helper()
		got := map[string]string{}
		for _, state := range h.ServiceStates(id).States {
			if state.Status == "running" {
				got[state.ID] = state.RunID
			}
		}
		if len(h.sessions.Running(id)) != len(ids) || len(got) != len(ids) {
			t.Fatalf("running %v, want %v", got, ids)
		}
		for _, sid := range ids {
			if got[sid] == "" {
				t.Fatalf("missing %s", sid)
			}
		}
		return got
	}
	if err := h.StartService(ctx, id, shared); err != nil {
		t.Fatal(err)
	}
	check(h.StartGroup(ctx, id, a))
	check(h.StopGroup(ctx, id, a))
	running()
	if err := h.StartService(ctx, id, shared); err != nil {
		t.Fatal(err)
	}
	run := running(shared)[shared]
	check(h.StartGroup(ctx, id, a))
	check(h.StartGroup(ctx, id, a))
	check(h.StartGroup(ctx, id, b))
	if running(shared, api, db)[shared] != run {
		t.Fatal("duplicate launch")
	}
	check(h.StopGroup(ctx, id, a))
	running(shared, db)
	check(h.StopGroup(ctx, id, b))
	running()
	check(h.StartGroup(ctx, id, a))
	check(h.StartGroup(ctx, id, b))
	if err := h.StopService(ctx, id, shared); err != nil {
		t.Fatal(err)
	}
	running(api, db)
	check(h.StartGroup(ctx, id, a))
	running(shared, api, db)
	check(h.StopGroup(ctx, id, a))
	running(shared, db)
	// 保存失败不能提前解除 B 对共享成员的使用。
	stale := cfg
	stale.Version--
	stale.Groups = cfg.Groups[:1]
	if _, err := h.SaveServices(ctx, id, stale); err == nil {
		t.Fatal("stale save")
	}
	check(h.StopGroup(ctx, id, a))
	running(shared, db)
	cfg.Groups[1].ServiceIDs = []string{db, api}
	cfg = save(cfg)
	running(shared, db)
	check(h.StopGroup(ctx, id, b))
	running(shared)
	check(h.StopGroup(ctx, id, a))
	running()
	check(h.StartGroup(ctx, id, a))
	cfg.Groups[1].ServiceIDs = []string{shared}
	cfg = save(cfg)
	check(h.StopGroup(ctx, id, a))
	running()
	check(h.StartGroup(ctx, id, b))
	cfg.Groups = cfg.Groups[:1]
	save(cfg)
	running(shared)
	if _, err := h.StopGroup(ctx, id, b); err == nil {
		t.Fatal("accepted deleted group")
	}
	check(h.StopGroup(ctx, id, a))
	running()
}

func TestGroupPartialFailure(t *testing.T) {
	h := newHarness(t)
	w := h.add(t)
	ctx := t.Context()
	path := filepath.Join(w.Path, "member")
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	cfg, err := h.SaveServices(ctx, w.ID, store.Services{Services: []store.Service{
		{Command: "read value", Dir: path}, {Command: "read value"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	first, second := cfg.Services[0].ID, cfg.Services[1].ID
	cfg.Groups = []store.Group{{Name: "test", ServiceIDs: []string{first, second}}}
	cfg, err = h.SaveServices(ctx, w.ID, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(path, path+"-moved"); err != nil {
		t.Fatal(err)
	}
	results, err := h.StartGroup(ctx, w.ID, cfg.Groups[0].ID)
	if err != nil || len(results) != 2 {
		t.Fatal(results, err)
	}
	if results[0].ServiceID != first || results[0].Error == "" {
		t.Fatal(results)
	}
	if results[1].ServiceID != second || results[1].Error != "" {
		t.Fatal(results)
	}
	if len(h.sessions.Running(w.ID)) != 1 {
		t.Fatal("successful member lost")
	}
	if err := os.Rename(path+"-moved", path); err != nil {
		t.Fatal(err)
	}
	if err := h.StartService(ctx, w.ID, first); err != nil {
		t.Fatal(err)
	}
	tasks, err := h.RemovalTasks(w.ID)
	if err != nil || len(tasks) != 2 {
		t.Fatal(tasks, err)
	}
	if err := h.Remove(ctx, w.ID, []string{tasks[0].RunID, tasks[1].RunID}); err != nil {
		t.Fatal(err)
	}
	if len(h.ServiceStates(w.ID).States) != 0 {
		t.Fatal("group survived removal")
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
}
