package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"
)

func TestOpen(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	db, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var enabled bool
	if err := db.db.QueryRowContext(ctx, "PRAGMA foreign_keys").Scan(&enabled); err != nil || !enabled {
		t.Fatalf("foreign keys %v, %v", enabled, err)
	}
	failure := errors.New("rollback")
	err = db.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "DROP TABLE workspaces"); err != nil {
			return err
		}
		return failure
	})
	if !errors.Is(err, failure) {
		t.Fatal(err)
	}
	if err := db.Insert(ctx, Reference{ID: "first", Path: "/first"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.db.ExecContext(ctx, "PRAGMA user_version=42"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if newer, err := Open(ctx, dir); err == nil {
		newer.Close()
		t.Fatal("accepted unsupported schema")
	}
	raw, err := sql.Open("sqlite", dir+"/workbench.db")
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	var path string
	err = raw.QueryRowContext(ctx, "SELECT path FROM workspaces WHERE id='first'").Scan(&path)
	if err != nil || path != "/first" {
		t.Fatalf("original data %q, %v", path, err)
	}
}
