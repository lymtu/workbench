package desktop

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"workbench/internal/vcs"
)

func TestVCSRequiresActiveMainWindow(t *testing.T) {
	w := &Windows{Main: &application.WebviewWindow{}, Panel: &application.WebviewWindow{}}
	s := &WorkspaceService{windows: w}
	for _, win := range []*application.WebviewWindow{w.Main, w.Panel} {
		ctx := context.WithValue(t.Context(), application.WindowKey, win)
		if s.VCSActivity(ctx).IsActive {
			t.Fatal("inactive window")
		}
		_, detectErr := s.VCSTools(ctx, "id")
		saveErr := s.SetVCSTool(ctx, "id", "jj")
		_, historyErr := s.VCSHistory(
			ctx,
			"id",
			"jj",
			false,
		)
		_, filesErr := s.VCSFiles(
			ctx,
			"id",
			"jj",
			"commit",
		)
		_, patchErr := s.VCSPatch(
			ctx,
			"id",
			"jj",
			"commit",
			vcs.File{},
		)
		for _, err := range []error{detectErr, saveErr, historyErr, filesErr, patchErr} {
			if !errors.Is(err, errInactive) {
				t.Fatalf("unexpected gate result %v", err)
			}
		}
	}
}

func TestVCSActivityRecovery(t *testing.T) {
	var a windowActivity
	active := func() bool { return true }
	first := a.observe(events.Common.WindowFocus, active)
	if !first.IsActive {
		t.Fatal("missing initial focus")
	}
	// 前端未读取失焦快照，恢复通知与多个查询同时到达。
	a.observe(events.Common.WindowLostFocus, active)
	want := Activity{IsActive: true, Epoch: first.Epoch + 1}
	var wg sync.WaitGroup
	for _, event := range []events.WindowEventType{events.Common.WindowFocus, events.Common.WindowShow, 0, 0} {
		wg.Go(func() {
			if got := a.observe(event, active); got != want {
				t.Errorf("unexpected recovery %+v, want %+v", got, want)
			}
		})
	}
	wg.Wait()

	a.observe(events.Common.WindowMinimise, active)
	a.observe(events.Common.WindowHide, active)
	if got := a.observe(events.Common.WindowShow, func() bool { return false }); got.IsActive || got.Epoch != want.Epoch {
		t.Fatalf("shown without focus %+v", got)
	}
	want.Epoch++
	if got := a.observe(events.Common.WindowFocus, active); got != want {
		t.Fatalf("unexpected focus %+v, want %+v", got, want)
	}
}

func TestVCSActivityIgnoresPanel(t *testing.T) {
	w := &Windows{Main: &application.WebviewWindow{}, Panel: &application.WebviewWindow{}}
	s := &WorkspaceService{windows: w}
	active := func() bool { return true }
	before := w.activity.observe(events.Common.WindowFocus, active)
	ctx := context.WithValue(t.Context(), application.WindowKey, w.Panel)
	if got := s.VCSActivity(ctx); got != (Activity{}) {
		t.Fatalf("panel got main activity %+v", got)
	}
	if after := w.activity.observe(0, active); after != before {
		t.Fatalf("panel changed main activity %+v", after)
	}
}
