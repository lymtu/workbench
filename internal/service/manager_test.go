package service

import (
	"context"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"workbench/internal/workspace"
)

func TestStartCancellation(t *testing.T) {
	key := Key{WorkspaceID: "workspace", ID: "svc"}
	var calls atomic.Int32
	entered := make(chan struct{})
	events := make(chan Change, 16)
	m := New(func(ctx context.Context, _, _ string) (workspace.Launch, error) {
		if calls.Add(1) == 1 {
			close(entered)
		}
		<-ctx.Done()
		return workspace.Launch{}, ctx.Err()
	}, func(c Change) { events <- c }, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	pending := m.Start(ctx, key, false)
	<-entered
	if err := <-m.Start(ctx, key, false); err != nil {
		t.Fatal(err)
	}
	if n := len(m.Tasks("workspace")); n != 1 {
		t.Fatalf("wanted one task, got %d", n)
	}
	if err := m.Stop(ctx, key); err != nil {
		t.Fatal(err)
	}
	if err := <-pending; !errors.Is(err, context.Canceled) {
		t.Fatalf("start %v", err)
	}
	got := m.Snapshot("workspace")
	if got.States[0].Status != "stopped" || calls.Load() != 1 {
		t.Fatalf("snapshot %+v, launches %d", got, calls.Load())
	}
	for {
		select {
		case <-ctx.Done():
			t.Fatal("no event for latest state")
		case event := <-events:
			if event.WorkspaceID != "workspace" {
				t.Fatal(event)
			}
			if event.Version == got.Version {
				return
			}
		}
	}
}

func TestRetry(t *testing.T) {
	for _, stopEarly := range []bool{false, true} {
		name := "limit"
		if stopEarly {
			name = "cancel"
		}
		t.Run(name, func(t *testing.T) {
			key := Key{WorkspaceID: "workspace", ID: "svc"}
			cfg := workspace.Launch{
				Dir: t.TempDir(), Shell: "/bin/sh", Command: "echo attempt; exit 17",
				AutoRestart: true, MaxRetries: 2,
			}
			if stopEarly {
				cfg.RetrySeconds = 1
			}
			var attempts atomic.Int32
			m := New(func(context.Context, string, string) (workspace.Launch, error) {
				attempts.Add(1)
				return cfg, nil
			}, nil, nil)
			t.Cleanup(func() {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				if err := m.Stop(ctx, key); err != nil {
					t.Error(err)
				}
			})
			if err := <-m.Start(t.Context(), key, false); err != nil {
				t.Fatal(err)
			}
			status := "failed"
			if stopEarly {
				status = "retrying"
			}
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				state := m.Snapshot(key.WorkspaceID).States[0]
				if state.Status != status {
					time.Sleep(10 * time.Millisecond)
					continue
				}
				if state.ExitCode == nil || *state.ExitCode != 17 {
					t.Fatal("missing exit code")
				}
				if stopEarly {
					if len(m.Tasks("")) != 1 {
						t.Fatal("retry omitted from removal confirmation")
					}
					if err := m.Stop(t.Context(), key); err != nil {
						t.Fatal(err)
					}
					time.Sleep(1100 * time.Millisecond)
					if attempts.Load() != 1 || len(m.Tasks("")) != 0 {
						t.Fatal("cancelled retry started")
					}
					return
				}
				if attempts.Load() != 3 || state.Retries != 2 {
					t.Fatalf("attempts %d, state %+v", attempts.Load(), state)
				}
				_, data, err := m.Lookup(state.RunID).Read(t.Context(), 0)
				if state.RunStart > uint64(len(data)) || !strings.HasPrefix(string(data[state.RunStart:]), "attempt\r\n") {
					t.Fatalf("retry boundary %d in %q", state.RunStart, data)
				}
				hasHistory := strings.Count(string(data), "重新启动") == 2 && strings.Count(string(data), "停止") == 3
				if err != nil || !hasHistory {
					t.Fatalf("retry output %q, %v", data, err)
				}
				return
			}
			t.Fatalf("unexpected state %+v", m.Snapshot(key.WorkspaceID))
		})
	}
}

func TestLaunchFailure(t *testing.T) {
	key := Key{WorkspaceID: "workspace", ID: "svc"}
	denied := errors.New("请重新授权 TOKEN")
	m := New(func(context.Context, string, string) (workspace.Launch, error) {
		return workspace.Launch{}, denied
	}, nil, nil)
	if err := <-m.Start(t.Context(), key, false); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	state := m.Snapshot(key.WorkspaceID).States[0]
	if state.Status != "failed" || state.RunID != "" {
		t.Fatalf("launched %+v", state)
	}
	if state.Error != denied.Error() || len(m.Tasks("")) != 0 {
		t.Fatalf("missing error %+v", state)
	}
}

func TestStopCancelsQueuedRestart(t *testing.T) {
	key := Key{WorkspaceID: "workspace", ID: "svc"}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	// 模拟已收到取消、尚未返回的凭据访问，保证重启仍在排队。
	release := make(chan struct{})
	var attempts atomic.Int32
	m := New(func(launch context.Context, _, _ string) (workspace.Launch, error) {
		attempts.Add(1)
		select {
		case <-release:
		case <-ctx.Done():
		}
		return workspace.Launch{}, launch.Err()
	}, nil, nil)
	initial := m.Start(ctx, key, false)
	restart := m.Start(ctx, key, true)
	if state := m.Snapshot(key.WorkspaceID).States[0]; state.Status != "stopping" {
		t.Fatal(state)
	}
	stopped := make(chan error, 1)
	go func() { stopped <- m.Stop(ctx, key) }()
	select {
	case err := <-restart:
		if !errors.Is(err, context.Canceled) {
			t.Fatal("restart", err)
		}
	case <-ctx.Done():
		t.Fatal("queued restart not canceled")
	}
	close(release)
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
	if err := <-initial; !errors.Is(err, context.Canceled) {
		t.Fatal("launch", err)
	}
	if attempts.Load() != 1 || len(m.Tasks("")) != 0 {
		t.Fatal("queued launch escaped stop")
	}
}

func TestLaunchFailureAfterNormalExit(t *testing.T) {
	key := Key{WorkspaceID: "workspace", ID: "svc"}
	cfg := workspace.Launch{Dir: t.TempDir(), Shell: "/bin/sh", Command: "echo first"}
	denied := errors.New("请重新授权 TOKEN")
	var attempts atomic.Int32
	events := make(chan Change, 16)
	m := New(func(context.Context, string, string) (workspace.Launch, error) {
		if attempts.Add(1) == 1 {
			return cfg, nil
		}
		return workspace.Launch{}, denied
	}, func(c Change) { events <- c }, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	defer m.Stop(ctx, key)
	if err := <-m.Start(ctx, key, false); err != nil {
		t.Fatal(err)
	}
	for m.Snapshot(key.WorkspaceID).States[0].Status != "stopped" {
		select {
		case <-events:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	prev := m.Snapshot(key.WorkspaceID).States[0]
	if prev.ExitCode == nil || *prev.ExitCode != 0 {
		t.Fatal("missing normal exit")
	}
	if err := <-m.Start(ctx, key, false); !errors.Is(err, denied) {
		t.Fatal(err)
	}
	next := m.Snapshot(key.WorkspaceID).States[0]
	if next.Status != "failed" || next.ExitCode != nil {
		t.Fatalf("stale exit code after launch failure: %+v", next)
	}
	if next.RunID != prev.RunID || m.Lookup(prev.RunID) == nil {
		t.Fatal("lost previous output")
	}
}
