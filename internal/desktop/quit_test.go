package desktop

import (
	"sync"
	"testing"
	"time"
)

func TestQuitGuard(t *testing.T) {
	requests := make(chan string, 8)
	expired := make(chan string, 1)
	quit := make(chan struct{}, 1)
	guard := NewQuitGuard(
		func(id string) { requests <- id },
		func(id string) { expired <- id },
		func() { quit <- struct{}{} },
	)
	s := &WorkspaceService{guard: guard}
	if !guard.ShouldQuit() {
		t.Fatal("blocked before editor was ready")
	}
	s.Ready()
	request := func() string {
		t.Helper()
		if guard.ShouldQuit() {
			t.Fatal("allowed exit before save")
		}
		select {
		case id := <-requests:
			return id
		case <-time.After(time.Second):
			t.Fatal("missing save request")
			return ""
		}
	}
	first := request()
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if guard.ShouldQuit() {
				t.Error("repeat request allowed exit")
			}
		})
	}
	wg.Wait()
	if !s.FinishFlush(first, false) {
		t.Fatal("failed save not acknowledged")
	}
	second := request()
	guard.expire(second)
	select {
	case id := <-expired:
		if id != second {
			t.Fatal("wrong timeout id")
		}
	default:
		t.Fatal("missing timeout")
	}
	third := request()
	if s.FinishFlush(second, true) || s.FinishFlush("", true) {
		t.Fatal("stale or empty response accepted")
	}
	guard.expire(second)
	select {
	case <-quit:
		t.Fatal("exited after failure")
	default:
	}
	if !s.FinishFlush(third, true) || s.FinishFlush(third, true) {
		t.Fatal("save confirmation must succeed exactly once")
	}
	select {
	case <-quit:
		if !guard.ShouldQuit() {
			t.Fatal("blocked final exit")
		}
	case <-time.After(time.Second):
		t.Fatal("did not retry exit after save")
	}
}
