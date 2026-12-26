package service

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"workbench/internal/store"
	"workbench/internal/workspace"
)

func TestConcurrentGroupLaunch(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var attempts atomic.Int32
	release := make(chan struct{})
	denied := errors.New("缺少凭据")
	m := New(func(context.Context, string, string) (workspace.Launch, error) {
		attempts.Add(1)
		select {
		case <-release:
		case <-ctx.Done():
		}
		return workspace.Launch{}, denied
	}, nil, nil)
	a := store.Group{ID: "a", ServiceIDs: []string{"shared"}}
	b := store.Group{ID: "b", ServiceIDs: []string{"shared"}}
	first := m.StartGroup(ctx, "w", a)
	second := m.StartGroup(ctx, "w", b)
	m.StopGroup("w", a).Wait(ctx)
	if status := m.Snapshot("w").States[0].Status; status != "starting" {
		t.Fatal(status)
	}
	close(release)
	for _, op := range []GroupOperation{first, second} {
		if result := op.Wait(ctx); len(result) != 1 || result[0].Error != denied.Error() {
			t.Fatal(result)
		}
	}
	if attempts.Load() != 1 {
		t.Fatalf("started %d times", attempts.Load())
	}
}

func TestGroupRetryCancellation(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cfg := workspace.Launch{
		Dir: t.TempDir(), Shell: "/bin/sh", Command: "exit 17",
		AutoRestart: true, MaxRetries: 1, RetrySeconds: 60,
	}
	changes := make(chan Change, 10)
	resolve := func(context.Context, string, string) (workspace.Launch, error) { return cfg, nil }
	m := New(resolve, func(c Change) { changes <- c }, nil)
	defer m.Stop(ctx, Key{WorkspaceID: "w", ID: "shared"})
	a := store.Group{ID: "a", ServiceIDs: []string{"shared"}}
	b := store.Group{ID: "b", ServiceIDs: []string{"shared"}}
	if result := m.StartGroup(ctx, "w", a).Wait(ctx); result[0].Error != "" {
		t.Fatal(result)
	}
	for m.Snapshot("w").States[0].Status != "retrying" {
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-changes:
		}
	}
	m.StartGroup(ctx, "w", b).Wait(ctx)
	m.StopGroup("w", a).Wait(ctx)
	if state := m.Snapshot("w").States[0]; state.Status != "retrying" {
		t.Fatal(state)
	}
	m.StopGroup("w", b).Wait(ctx)
	if len(m.Tasks("w")) != 0 {
		t.Fatal("retry survived stop")
	}
	if state := m.Snapshot("w").States[0]; state.Status != "stopped" {
		t.Fatal(state)
	}
}
