package desktop

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"workbench/internal/store"
)

func (h *harness) runToExit(t *testing.T, id, serviceID string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	// 不连接终端流，短命进程的首尾输出仍须写入。
	if err := h.StartService(ctx, id, serviceID); err != nil {
		t.Fatal(err)
	}
	for {
		for _, state := range h.ServiceStates(id).States {
			if state.ID != serviceID {
				continue
			}
			if state.Status == "failed" {
				t.Fatal(state.Error)
			}
			if state.Status == "stopped" {
				return
			}
		}
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-time.After(time.Millisecond):
		}
	}
}

func TestOptionalServiceLog(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	w := h.add(t)
	h.open(t, w.ID)
	cfg, err := h.SaveServices(ctx, w.ID, store.Services{Services: []store.Service{{Command: "echo private"}}})
	if err != nil {
		t.Fatal(err)
	}
	id := cfg.Services[0].ID
	h.runToExit(t, w.ID, id)
	root := filepath.Join(h.dataDir, "logs")
	if _, err := os.Stat(root); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("unexpected log directory", err)
	}
	cfg.Services[0].Command = "echo saved"
	cfg.Services[0].SaveLogs = true
	cfg, err = h.SaveServices(ctx, w.ID, cfg)
	if err != nil {
		t.Fatal(err)
	}
	h.runToExit(t, w.ID, id)
	h.runToExit(t, w.ID, id)
	cfg.Services[0].SaveLogs = false
	cfg.Services[0].Command = "echo disabled"
	cfg, err = h.SaveServices(ctx, w.ID, cfg)
	if err != nil {
		t.Fatal(err)
	}
	h.runToExit(t, w.ID, id)
	text, err := h.ServiceLog(ctx, w.ID, id)
	hasRuns := strings.Count(text, "saved") == 2 && strings.Count(text, "启动") == 2
	if err != nil || !hasRuns {
		t.Fatalf("history %q %v", text, err)
	}
	if strings.Contains(text, "private") || strings.Contains(text, "disabled") {
		t.Fatal("recorded disabled run", text)
	}
	other := h.add(t)
	if _, err := h.ServiceLog(ctx, other.ID, id); err == nil {
		t.Fatal("read foreign service")
	}
	cfg.Services = []store.Service{}
	if _, err := h.SaveServices(ctx, w.ID, cfg); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, w.ID, id)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("service log retained", err)
	}
}

func TestLogCleanupRetry(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	w := h.add(t)
	projectLog := filepath.Join(w.Path, "project.log")
	if err := os.WriteFile(projectLog, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	svc := store.Service{Command: "echo service", SaveLogs: true}
	cfg, err := h.SaveServices(ctx, w.ID, store.Services{Services: []store.Service{svc}})
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(h.dataDir, "logs")
	if err := os.Symlink(w.Path, root); err != nil {
		t.Fatal(err)
	}
	h.runToExit(t, w.ID, cfg.Services[0].ID)
	select {
	case <-h.writeWarning:
	case <-time.After(3 * time.Second):
		t.Fatal("missing write warning")
	}
	if err := h.Remove(ctx, w.ID, nil); err != nil {
		t.Fatal(err)
	}
	if h.LogWarning() == "" || h.RetryLogCleanup(ctx) == "" {
		t.Fatal("failed cleanup lost")
	}
	if err := os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if warning := h.RetryLogCleanup(ctx); warning != "" {
		t.Fatal(warning)
	}
	if data, err := os.ReadFile(projectLog); err != nil || string(data) != "keep" {
		t.Fatal("project log changed", err)
	}
}

func TestSaveAppSettings(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	c, err := h.LogLimits(ctx)
	if err != nil || c != (store.LogLimits{Days: 7, MaxMB: 100}) {
		t.Fatal(c, err)
	}
	w := h.add(t)
	svc := store.Service{Command: "echo saved", SaveLogs: true}
	cfg, err := h.SaveServices(ctx, w.ID, store.Services{Services: []store.Service{svc}})
	if err != nil {
		t.Fatal(err)
	}
	id := cfg.Services[0].ID
	h.runToExit(t, w.ID, id)
	if _, err := h.ServiceLog(ctx, w.ID, id); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(filepath.Join(h.dataDir, "logs"), w.ID, id)
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) == 0 {
		t.Fatal("missing logs", err)
	}
	old := time.Now().Add(-48 * time.Hour)
	for _, entry := range entries {
		if err := os.Chtimes(filepath.Join(root, entry.Name()), old, old); err != nil {
			t.Fatal(err)
		}
	}
	shell := store.Config{Shell: "/bin/sh"}
	limits := store.LogLimits{Days: 1, MaxMB: 1}
	stale := limits
	stale.Version++
	for _, invalid := range []store.LogLimits{{MaxMB: 10}, stale} {
		update := store.AppSettings{AppShell: &shell, LogLimits: &invalid}
		if saved, err := h.SaveAppSettings(ctx, update); err == nil || saved != (store.AppSettings{}) {
			t.Fatal("invalid or stale limits accepted", saved, err)
		}
		if got, err := h.AppShell(ctx); err != nil || got != (Config{}) {
			t.Fatal("shell changed despite failed save", got, err)
		}
		if got, err := h.LogLimits(ctx); err != nil || got != c {
			t.Fatal("limits changed despite failed save", got, err)
		}
		for _, entry := range entries {
			if _, err := os.Stat(filepath.Join(root, entry.Name())); err != nil {
				t.Fatal("log lost despite failed save", err)
			}
		}
	}
	saved, err := h.SaveAppSettings(ctx, store.AppSettings{AppShell: &shell, LogLimits: &limits})
	if err != nil {
		t.Fatal(err)
	}
	if saved.AppShell == nil || *saved.AppShell != (store.Config{Version: 1, Shell: "/bin/sh"}) {
		t.Fatal("unexpected shell", saved.AppShell)
	}
	if saved.LogLimits == nil || *saved.LogLimits != (store.LogLimits{Version: 1, Days: 1, MaxMB: 1}) {
		t.Fatal("unexpected limits", saved.LogLimits)
	}
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 0 {
		t.Fatal("expired logs retained", entries, err)
	}
	if _, err := h.SaveAppSettings(ctx, store.AppSettings{LogLimits: &c}); err == nil {
		t.Fatal("stale settings accepted")
	}
	if got, err := h.LogLimits(ctx); err != nil || got != *saved.LogLimits {
		t.Fatal(got, err)
	}
}

func TestSaveAppSettingsCleanupWarning(t *testing.T) {
	h := newHarness(t)
	ctx := t.Context()
	root := filepath.Join(h.dataDir, "logs")
	if err := os.Symlink(t.TempDir(), root); err != nil {
		t.Fatal(err)
	}
	update := store.AppSettings{AppShell: &store.Config{Shell: "/bin/sh"}}
	if _, err := h.SaveAppSettings(ctx, update); err != nil || h.LogWarning() != "" {
		t.Fatal("shell save triggered log cleanup", err, h.LogWarning())
	}

	update.AppShell = &store.Config{Version: 1}
	update.LogLimits = &store.LogLimits{Days: 2, MaxMB: 5}
	saved, err := h.SaveAppSettings(ctx, update)
	if err != nil || h.LogWarning() == "" {
		t.Fatal("expected successful save with cleanup warning", err, h.LogWarning())
	}
	if saved.AppShell == nil || saved.LogLimits == nil {
		t.Fatal("incomplete save result", saved)
	}
	if err := os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if warning := h.RetryLogCleanup(ctx); warning != "" {
		t.Fatal(warning)
	}
	if got, err := h.AppShell(ctx); err != nil || got != (Config{Version: 2}) {
		t.Fatal(got, err)
	}
	if got, err := h.LogLimits(ctx); err != nil || got != (store.LogLimits{Version: 1, Days: 2, MaxMB: 5}) {
		t.Fatal(got, err)
	}
}
