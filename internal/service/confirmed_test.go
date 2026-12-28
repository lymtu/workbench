package service

import (
	"context"
	"errors"
	"maps"
	"testing"
	"testing/synctest"
	"time"

	"workbench/internal/workspace"
)

func taskIDs(tasks []Task) map[string]struct{} {
	ids := make(map[string]struct{}, len(tasks))
	for _, task := range tasks {
		ids[task.ID()] = struct{}{}
	}
	return ids
}

func TestStopConfirmedRejectsReplacement(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := New(func(ctx context.Context, _, _ string) (workspace.Launch, error) {
			<-ctx.Done()
			return workspace.Launch{}, ctx.Err()
		}, nil, nil)
		key := Key{WorkspaceID: "w", ID: "app"}
		initial := m.Start(t.Context(), key, false)
		peer := m.Start(t.Context(), Key{WorkspaceID: "w", ID: "peer"}, false)
		other := m.Start(t.Context(), Key{WorkspaceID: "other", ID: "app"}, false)
		old := taskIDs(m.Tasks("w"))
		restart := m.Start(t.Context(), key, true)
		if err := <-initial; !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
		synctest.Wait()

		current := taskIDs(m.Tasks("w"))
		all := taskIDs(m.Tasks(""))
		version := m.Snapshot("w").Version
		hasExpectedCounts := len(current) == 2 && len(all) == 3
		if maps.Equal(old, current) || !hasExpectedCounts {
			t.Fatal("expected a replacement, a peer and another workspace")
		}
		for _, tc := range []struct {
			scope string
			ids   map[string]struct{}
		}{
			{scope: "w", ids: old},
			{scope: "w", ids: map[string]struct{}{}},
			{scope: "w", ids: all},
			{scope: "", ids: current},
		} {
			before := maps.Clone(tc.ids)
			pending, err := m.StopConfirmed(tc.scope, tc.ids)
			rejected := err != nil && err.Error() == "任务列表已更改，请重新确认"
			if !rejected || len(pending) != 0 {
				t.Fatalf("expected rejection for %q with %v", tc.scope, before)
			}
			synctest.Wait()
			changed := m.Snapshot("w").Version != version || !maps.Equal(all, taskIDs(m.Tasks("")))
			if !maps.Equal(before, tc.ids) || changed {
				t.Fatal("stale confirmation changed input or tasks")
			}
		}

		before := maps.Clone(current)
		pending, err := m.StopConfirmed("w", current)
		if !maps.Equal(current, before) {
			t.Fatal("stop changed confirmation")
		}
		if err != nil || len(pending) != 2 {
			t.Fatalf("unexpected stop result %v, %v", pending, err)
		}
		for _, p := range pending {
			if err := p.Wait(t.Context()); err != nil {
				t.Fatal(err)
			}
		}
		if !errors.Is(<-restart, context.Canceled) || !errors.Is(<-peer, context.Canceled) {
			t.Fatal("confirmed launches not canceled")
		}
		if len(m.Tasks("w")) != 0 || len(m.Tasks("other")) != 1 {
			t.Fatal("stop crossed workspace boundary")
		}
		pending, err = m.StopConfirmed("", taskIDs(m.Tasks("")))
		if err != nil || len(pending) != 1 {
			t.Fatal(pending, err)
		}
		if err := pending[0].Wait(t.Context()); err != nil || !errors.Is(<-other, context.Canceled) {
			t.Fatal("global stop failed", err)
		}
	})
}

func TestStopConfirmedQueuedRestart(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		m := New(func(ctx context.Context, _, _ string) (workspace.Launch, error) {
			<-release
			return workspace.Launch{}, ctx.Err()
		}, nil, nil)
		key := Key{WorkspaceID: "w", ID: "app"}
		initial := m.Start(t.Context(), key, false)
		old := taskIDs(m.Tasks(""))
		restart := m.Start(t.Context(), key, true)
		if _, err := m.StopConfirmed("", old); err == nil {
			t.Fatal("accepted confirmation from before restart")
		}
		select {
		case <-restart:
			t.Fatal("stale confirmation canceled queued restart")
		default:
		}

		pending, err := m.StopConfirmed("", taskIDs(m.Tasks("")))
		if err != nil {
			t.Fatal(err)
		}
		if len(pending) != 1 || pending[0].Title() != "服务启动中" {
			t.Fatal(pending, err)
		}
		if err := <-restart; !errors.Is(err, context.Canceled) {
			t.Fatal("restart", err)
		}
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if err := pending[0].Wait(ctx); !errors.Is(err, context.Canceled) {
			t.Fatal("wait", err)
		}
		close(release)
		if err := pending[0].Wait(t.Context()); err != nil {
			t.Fatal(err)
		}
		if !errors.Is(<-initial, context.Canceled) || len(m.Tasks("")) != 0 {
			t.Fatal("queued restart escaped stop")
		}
	})
}

func TestStopConfirmedRetry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		key := Key{WorkspaceID: "w", ID: "app"}
		m := New(func(context.Context, string, string) (workspace.Launch, error) {
			t.Error("canceled retry launched")
			return workspace.Launch{}, context.Canceled
		}, nil, nil)
		e := &entry{state: State{Title: "app"}, taskID: "previous"}
		m.entries[key] = e
		old := taskIDs(m.Tasks(""))
		m.mu.Lock()
		m.schedule(key, e, time.Second)
		m.mu.Unlock()
		if _, err := m.StopConfirmed("", old); err == nil || e.timer == nil {
			t.Fatal("stale confirmation affected scheduled retry")
		}
		pending, err := m.StopConfirmed("", taskIDs(m.Tasks("")))
		if err != nil {
			t.Fatal(err)
		}
		if len(pending) != 1 || pending[0].Title() != "app" {
			t.Fatal(pending, err)
		}
		if err := pending[0].Wait(t.Context()); err != nil {
			t.Fatal(err)
		}
		// 推进虚拟时钟越过原定重试时刻。
		time.Sleep(2 * time.Second)
		synctest.Wait()
		if len(m.Tasks("")) != 0 || e.timer != nil {
			t.Fatal("retry survived confirmation")
		}
	})
}
