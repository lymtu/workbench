package workbench

import (
	"context"
	"errors"
	"testing"

	"workbench/internal/store"
	"workbench/internal/workspace"
)

type failingSession struct {
	Session
	done chan struct{}
	err  error
}

func (s *failingSession) ID() string            { return "run" }
func (s *failingSession) Title() string         { return "test" }
func (s *failingSession) Done() <-chan struct{} { return s.done }
func (s *failingSession) Stop(context.Context) error {
	if s.err == nil {
		close(s.done)
	}
	return s.err
}

func TestStopFailureAllowsRetry(t *testing.T) {
	ctx := t.Context()
	db, err := store.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	registry := workspace.New(db)
	entry, err := registry.Add(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := NewSessions(registry, nil, nil)
	process := &failingSession{done: make(chan struct{}), err: errors.New("cannot verify")}
	s.tabs[tab{workspace: entry.ID, target: "test"}] = process
	ids := []string{process.ID()}
	if err := s.Quit(ctx, ids); !errors.Is(err, process.err) || s.isQuitting {
		t.Fatalf("quit %v", err)
	}
	if err := s.Remove(ctx, entry.ID, ids); !errors.Is(err, process.err) {
		t.Fatalf("remove %v", err)
	}
	if _, err := registry.Config(ctx, entry.ID); err != nil {
		t.Fatal("lost reference", err)
	}
	if got, err := s.Lookup(process.ID()); err != nil || got != process {
		t.Fatal("lost session", err)
	}
	process.err = nil
	if err := s.Remove(ctx, entry.ID, ids); err != nil {
		t.Fatal(err)
	}
	if _, err := registry.Config(ctx, entry.ID); err == nil {
		t.Fatal("still registered")
	}
	if _, err := s.Lookup(process.ID()); err == nil {
		t.Fatal("still managed")
	}
}
