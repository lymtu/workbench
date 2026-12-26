package store

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func legacyDatabase(t *testing.T) (string, *sql.DB) {
	t.Helper()
	dir := t.TempDir()
	raw, err := sql.Open("sqlite", filepath.Join(dir, "workbench.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { raw.Close() })
	_, err = raw.ExecContext(t.Context(), `CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL UNIQUE
);
INSERT INTO workspaces VALUES ('original','/project');
PRAGMA user_version=1;`)
	if err != nil {
		t.Fatal(err)
	}
	return dir, raw
}

func TestMigrateWorkspace(t *testing.T) {
	ctx := t.Context()
	dir, raw := legacyDatabase(t)
	if err := raw.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	refs, err := db.References(ctx)
	if err != nil || len(refs) != 1 {
		t.Fatalf("references %+v, %v", refs, err)
	}
	if refs[0] != (Reference{ID: "original", Path: "/project"}) {
		t.Fatalf("reference changed %+v", refs[0])
	}
	path, tool, err := db.VCSConfig(ctx, "original")
	if err != nil || path != "/project" {
		t.Fatalf("migrated path %q, %v", path, err)
	}
	if tool != "" {
		t.Fatalf("unexpected preference %q", tool)
	}
	if got, err := db.Config(ctx, "original"); err != nil || got != (Config{}) {
		t.Fatalf("migrated config %+v, %v", got, err)
	}
}

func TestMigrationRollback(t *testing.T) {
	ctx := t.Context()
	dir, raw := legacyDatabase(t)
	if _, err := raw.ExecContext(ctx, "CREATE TABLE layout (id INTEGER)"); err != nil {
		t.Fatal(err)
	}
	if db, err := Open(ctx, dir); err == nil {
		db.Close()
		t.Fatal("migration should fail on table conflict")
	}
	var version, columns int
	if err := raw.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil || version != 1 {
		t.Fatalf("schema version %d, %v", version, err)
	}
	query := "SELECT count(*) FROM pragma_table_info('workspaces')"
	if err := raw.QueryRowContext(ctx, query).Scan(&columns); err != nil || columns != 2 {
		t.Fatalf("column count %d, %v", columns, err)
	}
	var path string
	query = "SELECT path FROM workspaces WHERE id='original'"
	if err := raw.QueryRowContext(ctx, query).Scan(&path); err != nil || path != "/project" {
		t.Fatalf("original path %q, %v", path, err)
	}
}

func TestRemoveRollback(t *testing.T) {
	ctx := t.Context()
	db, err := Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Insert(ctx, Reference{ID: "first", Path: "/project"}); err != nil {
		t.Fatal(err)
	}
	saved, err := db.SaveConfig(ctx, "first", Config{Shell: "/bin/sh"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.db.ExecContext(ctx, `INSERT INTO layout VALUES(1,'{"version":99}')`); err != nil {
		t.Fatal(err)
	}
	if err := db.Remove(ctx, "first"); err == nil {
		t.Fatal("ignored unsupported layout")
	}
	if got, err := db.Config(ctx, "first"); err != nil || got != saved {
		t.Fatalf("failed removal lost workspace %+v, %v", got, err)
	}
}

func TestMigrateGroups(t *testing.T) {
	ctx := t.Context()
	dir, raw := legacyDatabase(t)
	// 在临时数据库构建版本 3，保留已有服务和版本号。
	_, err := raw.ExecContext(ctx, `ALTER TABLE workspaces ADD COLUMN shell TEXT NOT NULL DEFAULT '';
 ALTER TABLE workspaces ADD COLUMN config_version INTEGER NOT NULL DEFAULT 0;
 CREATE TABLE layout (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	legacy := &Store{db: raw}
	if err := legacy.write(ctx, migrateServices); err != nil {
		t.Fatal(err)
	}
	_, err = raw.ExecContext(ctx, `INSERT INTO services VALUES('original','one','run','','',0,0,0,0);
 UPDATE workspaces SET services_version=5;`)
	if err != nil {
		t.Fatal(err)
	}
	if err := raw.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	cfg, err := db.Services(ctx, "original")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Version != 5 || cfg.Groups == nil {
		t.Fatal(cfg)
	}
	if len(cfg.Services) != 1 || cfg.Services[0].Command != "run" {
		t.Fatal(cfg)
	}
	other := Reference{ID: "other", Path: "/other"}
	if err := db.Insert(ctx, other); err != nil {
		t.Fatal(err)
	}
	foreign := Services{Groups: []Group{{ID: "bad", Name: "bad", ServiceIDs: []string{"one"}}}}
	if err := db.SaveServices(ctx, other, foreign); err == nil {
		t.Fatal("accepted foreign member")
	}
	got, err := db.Services(ctx, other.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Version != 0 || len(got.Groups) != 0 {
		t.Fatal("failed save changed config", got)
	}
}
