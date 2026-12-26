package desktop

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"workbench/internal/store"
)

func TestServiceTerminal(t *testing.T) {
	h := newHarness(t)
	w := h.add(t)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	if err := os.Mkdir(filepath.Join(w.Path, "test"), 0700); err != nil {
		t.Fatal(err)
	}
	cfg, err := h.SaveServices(ctx, w.ID, store.Services{Services: []store.Service{{
		Dir: "test", Shell: "/bin/sh", Command: "echo \"$WORKBENCH_TEST $PWD\"; read reply; echo got-$reply; exit 0",
		Environment: store.Environment{
			Files:     []string{"missing"},
			Variables: []store.Variable{{Name: "WORKBENCH_TEST", Value: "中文"}},
		},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	id := cfg.Services[0].ID
	if len(h.ServiceStates(w.ID).States) != 0 {
		t.Fatal("save started service")
	}
	if err := h.StartService(ctx, w.ID, id); err != nil {
		t.Fatal(err)
	}
	first := h.ServiceStates(w.ID).States[0]
	if first.RunStart != 0 {
		t.Fatal("first run has retained history")
	}
	if first.Status != "running" || len(first.Warnings) != 1 {
		t.Fatalf("state %+v", first)
	}
	if _, err := h.SaveServices(ctx, w.ID, store.Services{Version: cfg.Version}); err == nil {
		t.Fatal("deleted active service")
	}
	session, err := h.sessions.Lookup(first.RunID)
	if err != nil {
		t.Fatal(err)
	}
	_, data, err := session.Read(ctx, 0)
	if err != nil || !strings.Contains(string(data), "中文 "+w.Path+"/test") {
		t.Fatalf("output %q %v", data, err)
	}
	cfg.Services[0].Command = "echo changed; read value"
	cfg, err = h.SaveServices(ctx, w.ID, cfg)
	if err != nil || h.ServiceStates(w.ID).States[0].RunID != first.RunID {
		t.Fatal("active command changed", err)
	}
	if err := session.Write(ctx, []byte("ok\r")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-session.Done():
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	for h.ServiceStates(w.ID).States[0].Status != "stopped" {
		if ctx.Err() != nil {
			t.Fatal(ctx.Err())
		}
		time.Sleep(time.Millisecond)
	}
	if code := h.ServiceStates(w.ID).States[0].ExitCode; code == nil || *code != 0 {
		t.Fatal("exit code")
	}
	if err := h.RestartService(ctx, w.ID, id); err != nil {
		t.Fatal(err)
	}
	second := h.ServiceStates(w.ID).States[0]
	if second.RunStart == 0 {
		t.Fatal("missing replay boundary")
	}
	if second.Title != cfg.Services[0].Command {
		t.Fatal("restart ignored changed command")
	}
	if _, err := h.sessions.Lookup(first.RunID); err == nil {
		t.Fatal("old input accepted")
	}
	current, err := h.sessions.Lookup(second.RunID)
	if err != nil {
		t.Fatal(err)
	}
	_, data, err = current.Read(ctx, 0)
	if err != nil || !strings.Contains(string(data), "got-ok") {
		t.Fatalf("history %q %v", data, err)
	}
	if !strings.Contains(string(data), "重新启动") {
		t.Fatal("missing separator")
	}
	if err := h.StopService(ctx, w.ID, id); err != nil {
		t.Fatal(err)
	}
	if _, err := h.SaveServices(ctx, w.ID, store.Services{Version: cfg.Version}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.sessions.Lookup(second.RunID); err == nil {
		t.Fatal("deleted service accessible")
	}
}

func TestManagedServices(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	a, b := h.add(t), h.add(t)
	run := func(id string) string {
		cfg, err := h.SaveServices(ctx, id, store.Services{Services: []store.Service{{Command: "read value"}}})
		if err != nil {
			t.Fatal(err)
		}
		sid := cfg.Services[0].ID
		if err := h.StartService(ctx, id, sid); err != nil {
			t.Fatal(err)
		}
		return sid
	}
	sid := run(a.ID)
	run(b.ID)
	if err := h.StartService(ctx, b.ID, sid); err == nil {
		t.Fatal("cross-workspace launch")
	}
	if h.tryQuit(t) || len(h.sessions.Running("")) != 2 {
		t.Fatal("quit cancellation stopped services")
	}
	tasks, err := h.RemovalTasks(a.ID)
	if err != nil || len(tasks) != 1 {
		t.Fatalf("tasks %+v %v", tasks, err)
	}
	if err := h.RestartService(ctx, a.ID, sid); err != nil {
		t.Fatal(err)
	}
	if err := h.Remove(ctx, a.ID, []string{tasks[0].RunID}); err == nil {
		t.Fatal("accepted stale confirmation")
	}
	tasks, err = h.RemovalTasks(a.ID)
	if err != nil || len(tasks) != 1 {
		t.Fatalf("tasks %+v %v", tasks, err)
	}
	if err := h.Remove(ctx, a.ID, []string{tasks[0].RunID}); err != nil {
		t.Fatal(err)
	}
	if len(h.sessions.Running("")) != 1 || len(h.ServiceStates(a.ID).States) != 0 {
		t.Fatal("incorrect removal scope")
	}
	if _, err := os.Stat(a.Path); err != nil {
		t.Fatal(err)
	}
	h.accept = true
	if !h.tryQuit(t) || len(h.sessions.Running("")) != 0 {
		t.Fatal("quit left service active")
	}
}
