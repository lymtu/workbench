package workbench

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workspace"
)

func TestLogRecovery(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	open := func() (*store.Store, *Logs) {
		db, err := store.Open(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { db.Close() })
		logs, err := OpenLogs(ctx, db, LogOptions{DataDir: dir})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(logs.Close)
		return db, logs
	}
	db, logs := open()
	saved, err := SaveAppSettings(
		ctx,
		workspace.New(db),
		logs,
		store.AppSettings{LogLimits: &store.LogLimits{Days: 10, MaxMB: 5}},
	)
	if err != nil || saved.LogLimits == nil {
		t.Fatal(saved, err)
	}
	for _, id := range []string{"first", "second"} {
		ref := store.Reference{ID: id, Path: t.TempDir()}
		if err := db.Insert(ctx, ref); err != nil {
			t.Fatal(err)
		}
		cfg := store.Services{Services: []store.Service{{ID: id, Command: "echo hello", SaveLogs: true}}}
		if err := db.SaveServices(ctx, ref, cfg); err != nil {
			t.Fatal(err)
		}
		logs.start(service.Key{WorkspaceID: id, ID: id})([]byte("hello " + id))
	}
	// 模拟删除事务已提交、清理尚未执行就退出。
	if err := db.Remove(ctx, "first"); err != nil {
		t.Fatal(err)
	}
	logs.Close()
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	removed := filepath.Join(dir, "logs", "first")
	if _, err := os.Stat(removed); err != nil {
		t.Fatal(err)
	}
	db, logs = open()
	if _, err := os.Stat(removed); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("removal not completed", err)
	}
	if jobs, err := db.PendingLogs(ctx); err != nil || len(jobs) > 0 {
		t.Fatal(jobs, err)
	}
	if got, err := logs.Limits(ctx); err != nil || got != *saved.LogLimits {
		t.Fatal(got, err)
	}
	text, err := logs.Tail(ctx, "second", "second")
	if err != nil || !strings.Contains(text, "hello second") {
		t.Fatal(text, err)
	}
}
