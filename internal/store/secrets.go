package store

import (
	"context"
	"database/sql"
	"fmt"
)

func migrateServices(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
ALTER TABLE workspaces ADD COLUMN services_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE app_shell(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,shell TEXT NOT NULL);
INSERT INTO app_shell VALUES(1,0,'');
CREATE TABLE services(
 workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 id TEXT PRIMARY KEY NOT NULL CHECK(id!=''),
 command TEXT NOT NULL, dir TEXT NOT NULL, shell TEXT NOT NULL,
 auto_restart INTEGER NOT NULL,max_retries INTEGER NOT NULL,retry_seconds INTEGER NOT NULL,save_logs INTEGER NOT NULL,
 UNIQUE(workspace,id)
);
CREATE TABLE environment(
 workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 service TEXT,
 file TEXT NOT NULL DEFAULT '',name TEXT NOT NULL DEFAULT '',
 value TEXT NOT NULL DEFAULT '',secret TEXT NOT NULL DEFAULT '',
 CHECK((name='')!=(file='')), CHECK(secret='' OR value=''),
 FOREIGN KEY(workspace,service) REFERENCES services(workspace,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX secret_owner ON environment(secret) WHERE secret!='';
CREATE TABLE pending_secrets(ref TEXT PRIMARY KEY NOT NULL);
CREATE TRIGGER retire_secret AFTER DELETE ON environment WHEN old.secret!=''
 BEGIN INSERT INTO pending_secrets VALUES(old.secret); END;
CREATE TRIGGER retain_secret AFTER INSERT ON environment WHEN new.secret!=''
 BEGIN DELETE FROM pending_secrets WHERE ref=new.secret; END;
PRAGMA user_version=3;`)
	return err
}

// 写入钥匙串前持久化清理意图。只有成功提交引用的事务才会撤销对应任务。
func (s *Store) StageSecret(ctx context.Context, ref string) error {
	_, err := s.db.ExecContext(ctx, "INSERT INTO pending_secrets VALUES(?)", ref)
	if err != nil {
		return fmt.Errorf("登记钥匙串清理任务失败: %w", err)
	}
	return nil
}

func (s *Store) PendingSecrets(ctx context.Context) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT ref FROM pending_secrets
 WHERE NOT EXISTS(SELECT 1 FROM environment WHERE secret=ref)`)
	if err != nil {
		return nil, fmt.Errorf("查询待清理条目失败: %w", err)
	}
	defer rows.Close()
	refs := []string{}
	for rows.Next() {
		var ref string
		if err := rows.Scan(&ref); err != nil {
			return nil, fmt.Errorf("读取清理任务失败: %w", err)
		}
		refs = append(refs, ref)
	}
	return refs, rows.Err()
}

func (s *Store) FinishSecret(ctx context.Context, ref string) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM pending_secrets WHERE ref=?", ref)
	if err != nil {
		return fmt.Errorf("清除钥匙串任务失败: %w", err)
	}
	return nil
}
