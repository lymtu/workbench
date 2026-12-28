package store

import (
	"strings"
	"testing"
)

func TestSaveAppSettings(t *testing.T) {
	ctx := t.Context()
	db, err := Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if got, err := db.SaveAppSettings(ctx, AppSettings{}); err == nil || got != (AppSettings{}) {
		t.Fatalf("empty update returned %+v, %v", got, err)
	}
	shell := Config{Shell: "/bin/sh"}
	limits := LogLimits{Days: 2, MaxMB: 20}
	update := AppSettings{AppShell: &shell, LogLimits: &limits}
	saved, err := db.SaveAppSettings(ctx, update)
	if err != nil {
		t.Fatal(err)
	}
	if shell.Version != 0 || limits.Version != 0 {
		t.Fatal("save changed input versions")
	}
	wantShell := Config{Version: 1, Shell: "/bin/sh"}
	wantLimits := LogLimits{Version: 1, Days: 2, MaxMB: 20}
	if saved.AppShell == nil || *saved.AppShell != wantShell {
		t.Fatalf("saved shell %+v", saved.AppShell)
	}
	if saved.LogLimits == nil || *saved.LogLimits != wantLimits {
		t.Fatalf("saved limits %+v", saved.LogLimits)
	}

	checkFailure := func(message string) {
		t.Helper()
		beforeShell, beforeLimits := shell, limits
		got, err := db.SaveAppSettings(ctx, update)
		if err == nil || !strings.Contains(err.Error(), message) {
			t.Fatalf("want %q, got %v", message, err)
		}
		if got != (AppSettings{}) {
			t.Fatalf("partial result %+v", got)
		}
		if shell != beforeShell || limits != beforeLimits {
			t.Fatal("failed save changed input")
		}
		if got, err := db.AppShell(ctx); err != nil || got != wantShell {
			t.Fatalf("shell after failure %+v, %v", got, err)
		}
		if got, err := db.LogLimits(ctx); err != nil || got != wantLimits {
			t.Fatalf("limits after failure %+v, %v", got, err)
		}
	}
	shell = Config{Shell: "/bin/bash"}
	limits = LogLimits{Version: 1, Days: 3, MaxMB: 30}
	checkFailure("应用 Shell 已变更")
	shell.Version = 1
	limits.Version = 0
	checkFailure("服务日志设置已变更")

	_, err = db.db.ExecContext(ctx, `CREATE TRIGGER fail_limits BEFORE UPDATE ON log_limits
 BEGIN SELECT RAISE(ABORT, 'limits write failed'); END`)
	if err != nil {
		t.Fatal(err)
	}
	limits.Version = 1
	checkFailure("limits write failed")
}
