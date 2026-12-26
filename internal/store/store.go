package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite" // 本包封装驱动注册，调用方只操作工作区引用。
)

type Store struct{ db *sql.DB }

func Open(ctx context.Context, dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, fmt.Errorf("创建应用目录失败: %w", err)
	}
	dsn := url.URL{Scheme: "file", Path: filepath.Join(dir, "workbench.db"), RawQuery: "_pragma=foreign_keys(1)"}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, fmt.Errorf("打开工作台数据库失败: %w", err)
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if err := s.write(ctx, initialize); err != nil {
		db.Close()
		return nil, fmt.Errorf("初始化失败，请检查或从备份恢复 %s: %w", dsn.Path, err)
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) write(ctx context.Context, fn func(context.Context, *sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("开始事务失败: %w", err)
	}
	defer tx.Rollback()
	if err := fn(ctx, tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("提交事务失败: %w", err)
	}
	return nil
}

func initialize(ctx context.Context, tx *sql.Tx) error {
	var version int
	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	switch version {
	case 0:
		_, err := tx.ExecContext(ctx, `CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    path TEXT NOT NULL UNIQUE
);
PRAGMA user_version = 1;`)
		if err != nil {
			return err
		}
		fallthrough
	case 1:
		_, err := tx.ExecContext(ctx, `ALTER TABLE workspaces ADD COLUMN shell TEXT NOT NULL DEFAULT '';
ALTER TABLE workspaces ADD COLUMN config_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE layout (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
PRAGMA user_version = 2;`)
		if err != nil {
			return err
		}
		fallthrough
	case 2:
		if err := migrateServices(ctx, tx); err != nil {
			return err
		}
		fallthrough
	case 3:
		if err := migrateGroups(ctx, tx); err != nil {
			return err
		}
		fallthrough
	case 4:
		if err := migrateLogs(ctx, tx); err != nil {
			return err
		}
		fallthrough
	case 5:
		_, err := tx.ExecContext(ctx, `ALTER TABLE workspaces ADD COLUMN vcs_tool TEXT NOT NULL
 DEFAULT '' CHECK(vcs_tool IN ('','git','jj'));
PRAGMA user_version = 6;`)
		return err
	case 6:
		return nil
	default:
		return fmt.Errorf("不支持的数据库版本 %d", version)
	}
}

type Reference struct {
	ID   string
	Path string
}

func (s *Store) References(ctx context.Context) ([]Reference, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id,path FROM workspaces ORDER BY rowid")
	if err != nil {
		return nil, fmt.Errorf("查询工作区失败: %w", err)
	}
	defer rows.Close()
	refs := []Reference{}
	for rows.Next() {
		var ref Reference
		if err := rows.Scan(&ref.ID, &ref.Path); err != nil {
			return nil, fmt.Errorf("读取工作区失败: %w", err)
		}
		refs = append(refs, ref)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("遍历工作区失败: %w", err)
	}
	return refs, nil
}

func (s *Store) Insert(ctx context.Context, ref Reference) error {
	return s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		_, err := tx.ExecContext(
			ctx,
			"INSERT INTO workspaces(id,path) VALUES(?,?)",
			ref.ID,
			ref.Path,
		)
		if err != nil {
			return fmt.Errorf("添加工作区失败: %w", err)
		}
		return nil
	})
}

func (s *Store) Relocate(ctx context.Context, ref Reference) error {
	return s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		result, err := tx.ExecContext(
			ctx,
			"UPDATE workspaces SET path=? WHERE id=?",
			ref.Path,
			ref.ID,
		)
		if err != nil {
			return fmt.Errorf("重新定位失败: %w", err)
		}
		return checkReference(result)
	})
}

func (s *Store) Remove(ctx context.Context, id string) error {
	return s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, "DELETE FROM workspaces WHERE id=?", id)
		if err != nil {
			return fmt.Errorf("移除引用失败: %w", err)
		}
		if err := checkReference(result); err != nil {
			return err
		}
		return removeView(ctx, tx, id)
	})
}

func checkReference(result sql.Result) error {
	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("检查工作区变更失败: %w", err)
	}
	if n != 1 {
		return errors.New("工作区不存在")
	}
	return nil
}
