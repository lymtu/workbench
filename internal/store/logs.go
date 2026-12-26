package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

type LogLimits struct {
	Version int64 `json:"version"`
	Days    int   `json:"days"`
	MaxMB   int   `json:"maxMB"`
}

type LogRemoval struct {
	WorkspaceID string
	ServiceID   string // 空值表示整个工作区
}

// 保存时会删除并重建服务。重新插入同一 ID 必须在同一事务内撤销清理。
func migrateLogs(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE log_limits(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,
 days INTEGER NOT NULL,max_mb INTEGER NOT NULL);
INSERT INTO log_limits VALUES(1,0,7,100);
CREATE TABLE pending_logs(workspace TEXT NOT NULL,service TEXT NOT NULL,PRIMARY KEY(workspace,service));
CREATE TRIGGER retire_logs AFTER DELETE ON services
 BEGIN INSERT INTO pending_logs VALUES(old.workspace,old.id); END;
CREATE TRIGGER retain_logs AFTER INSERT ON services
 BEGIN DELETE FROM pending_logs WHERE workspace=new.workspace AND service=new.id; END;
CREATE TRIGGER retire_workspace_logs AFTER DELETE ON workspaces
 BEGIN
 DELETE FROM pending_logs WHERE workspace=old.id;
 INSERT INTO pending_logs VALUES(old.id,'');
 END;
PRAGMA user_version=5;`)
	return err
}

func (s *Store) LogLimits(ctx context.Context) (LogLimits, error) {
	var c LogLimits
	row := s.db.QueryRowContext(ctx, "SELECT version,days,max_mb FROM log_limits WHERE id=1")
	if err := row.Scan(&c.Version, &c.Days, &c.MaxMB); err != nil {
		return LogLimits{}, fmt.Errorf("读取服务日志设置失败: %w", err)
	}
	return c, nil
}

func (s *Store) SaveLogLimits(ctx context.Context, c LogLimits) (LogLimits, error) {
	row := s.db.QueryRowContext(
		ctx,
		"UPDATE log_limits SET version=version+1,days=?,max_mb=? WHERE id=1 AND version=? RETURNING version",
		c.Days,
		c.MaxMB,
		c.Version,
	)
	if err := row.Scan(&c.Version); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return LogLimits{}, errors.New("服务日志设置已变更，请重新加载")
		}
		return LogLimits{}, fmt.Errorf("保存服务日志设置失败: %w", err)
	}
	return c, nil
}

func (s *Store) PendingLogs(ctx context.Context) ([]LogRemoval, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT workspace,service FROM pending_logs p
 WHERE NOT EXISTS(SELECT 1 FROM workspaces WHERE id=p.workspace AND p.service='')
 AND NOT EXISTS(SELECT 1 FROM services WHERE workspace=p.workspace AND id=p.service)`)
	if err != nil {
		return nil, fmt.Errorf("查询日志清理任务失败: %w", err)
	}
	defer rows.Close()
	jobs := []LogRemoval{}
	for rows.Next() {
		var job LogRemoval
		if err := rows.Scan(&job.WorkspaceID, &job.ServiceID); err != nil {
			return nil, fmt.Errorf("读取日志清理任务失败: %w", err)
		}
		jobs = append(jobs, job)
	}
	return jobs, rows.Err()
}

func (s *Store) FinishLogRemoval(ctx context.Context, job LogRemoval) error {
	_, err := s.db.ExecContext(
		ctx,
		"DELETE FROM pending_logs WHERE workspace=? AND service=?",
		job.WorkspaceID,
		job.ServiceID,
	)
	if err != nil {
		return fmt.Errorf("清除日志任务失败: %w", err)
	}
	return nil
}
