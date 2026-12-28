package workbench

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workspace"
)

type failingSession struct {
	Session
	onID func()
	done chan struct{}
	err  error
}

func (s *failingSession) ID() string {
	if s.onID != nil {
		f := s.onID
		s.onID = nil
		f()
	}
	return "run"
}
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

func TestConfirmedStopRejectsReplacement(t *testing.T) {
	for _, action := range []string{"remove", "quit"} {
		t.Run(action, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			db, err := store.Open(ctx, t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			registry := workspace.New(db)
			w, err := registry.Add(ctx, t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(w.Path, "keep")
			if err := os.WriteFile(file, []byte("original"), 0600); err != nil {
				t.Fatal(err)
			}
			s := NewSessions(registry, nil, nil)
			terminal := &failingSession{done: make(chan struct{})}
			const target = "terminal:dd66c584-298a-44ba-b955-ac39925f17fe"
			s.tabs[tab{workspace: w.ID, target: target}] = terminal
			// 启动停在解析阶段，用取消信号直接观察每一代是否被停止。
			started := make(chan context.Context, 3)
			resolve := func(ctx context.Context, _, _ string) (workspace.Launch, error) {
				started <- ctx
				<-ctx.Done()
				return workspace.Launch{}, ctx.Err()
			}
			s.services = service.New(resolve, nil, nil)
			start := func(id string, restart bool) context.Context {
				t.Helper()
				key := service.Key{WorkspaceID: w.ID, ID: id}
				result := s.services.Start(ctx, key, restart)
				select {
				case launch := <-started:
					return launch
				case err := <-result:
					t.Fatal("unexpected launch result", err)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
				return nil
			}
			old := start("changing", false)
			stable := start("stable", false)
			stop := func(ids []string) error {
				if action == "quit" {
					return s.Quit(ctx, ids)
				}
				return s.Remove(ctx, w.ID, ids)
			}
			ids := func() []string {
				result := []string{}
				for _, task := range s.Running("") {
					result = append(result, task.ID())
				}
				return result
			}
			confirmed := ids()
			if len(confirmed) != 3 {
				t.Fatal(confirmed)
			}
			var replacement context.Context
			// 在核对普通终端时完成换代，覆盖旧实现两次读取服务清单之间的窗口。
			terminal.onID = func() { replacement = start("changing", true) }
			if err := stop(confirmed); err == nil || err.Error() != "任务列表已更改，请重新确认" {
				t.Fatalf("stale confirmation returned %v", err)
			}
			if old.Err() == nil || replacement == nil {
				t.Fatal("service did not restart")
			}
			fresh := ids()
			if len(fresh) != 3 || s.isQuitting {
				t.Fatal("lost active tasks or marked quitting", fresh)
			}
			for _, invalid := range [][]string{
				{}, {terminal.ID()}, append(slices.Clone(fresh), terminal.ID()), append(slices.Clone(fresh), "extra"),
			} {
				if err := stop(invalid); err == nil || err.Error() != "任务列表已更改，请重新确认" {
					t.Fatalf("invalid confirmation %v returned %v", invalid, err)
				}
			}
			if stable.Err() != nil || replacement.Err() != nil {
				t.Fatal("stopped an unconfirmed service")
			}
			if got, err := s.Lookup(terminal.ID()); err != nil || got != terminal {
				t.Fatal("lost terminal", err)
			}
			select {
			case <-terminal.Done():
				t.Fatal("stopped terminal")
			default:
			}
			if _, err := registry.Config(ctx, w.ID); err != nil {
				t.Fatal("lost reference", err)
			}
			if got, err := s.Open(ctx, w.ID, target); err != nil || got != terminal {
				t.Fatal("cannot reopen after rejected confirmation", err)
			}
			slices.Reverse(fresh)
			if err := stop(fresh); err != nil {
				t.Fatal(err)
			}
			if stable.Err() == nil || replacement.Err() == nil {
				t.Fatal("confirmed services still running")
			}
			select {
			case <-terminal.Done():
			default:
				t.Fatal("confirmed terminal still running")
			}
			if s.isQuitting != (action == "quit") || len(s.tabs) != 0 {
				t.Fatal("incorrect final session state")
			}
			if _, err := registry.Config(ctx, w.ID); (err == nil) != (action == "quit") {
				t.Fatal("incorrect final reference", err)
			}
			if data, err := os.ReadFile(file); err != nil || string(data) != "original" {
				t.Fatal("changed project file", err)
			}
		})
	}
}

func TestQuitChecksFinishedTerminal(t *testing.T) {
	s := NewSessions(nil, nil, nil)
	terminal := &failingSession{done: make(chan struct{}), err: errors.New("wait failed")}
	close(terminal.done)
	s.tabs[tab{workspace: "a", target: "test"}] = terminal
	if len(s.Running("")) != 0 {
		t.Fatal("finished terminal in confirmation")
	}
	if err := s.Quit(t.Context(), nil); !errors.Is(err, terminal.err) || s.isQuitting {
		t.Fatal("lost cleanup error", err)
	}
	if got, err := s.Lookup(terminal.ID()); err != nil || got != terminal {
		t.Fatal("lost finished terminal", err)
	}
}
