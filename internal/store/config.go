package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

type Config struct {
	Version int64  `json:"version"`
	Shell   string `json:"shell"`
}

// AppSettings 只包含本次保存的设置，nil 表示保持原值和版本。
type AppSettings struct {
	AppShell  *Config    `json:"appShell"`
	LogLimits *LogLimits `json:"logLimits"`
}

func (s *Store) SaveAppSettings(ctx context.Context, update AppSettings) (AppSettings, error) {
	if update.AppShell == nil && update.LogLimits == nil {
		return AppSettings{}, errors.New("没有要保存的应用设置")
	}
	var saved AppSettings
	err := s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		var err error
		if update.AppShell != nil {
			saved.AppShell, err = saveAppShell(ctx, tx, *update.AppShell)
			if err != nil {
				return err
			}
		}
		if update.LogLimits != nil {
			saved.LogLimits, err = saveLogLimits(ctx, tx, *update.LogLimits)
		}
		return err
	})
	if err != nil {
		return AppSettings{}, err
	}
	return saved, nil
}

func (s *Store) Config(ctx context.Context, id string) (Config, error) {
	var c Config
	row := s.db.QueryRowContext(ctx, "SELECT config_version,shell FROM workspaces WHERE id=?", id)
	if err := row.Scan(&c.Version, &c.Shell); err != nil {
		return Config{}, fmt.Errorf("读取工作区配置失败: %w", err)
	}
	return c, nil
}

func (s *Store) SaveConfig(ctx context.Context, id string, c Config) (Config, error) {
	err := s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		row := tx.QueryRowContext(
			ctx,
			`UPDATE workspaces SET shell=?,config_version=config_version+1
WHERE id=? AND config_version=? RETURNING config_version`,
			c.Shell,
			id,
			c.Version,
		)
		if err := row.Scan(&c.Version); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return errors.New("工作区已移除或配置已变更，请重新加载")
			}
			return fmt.Errorf("保存配置失败: %w", err)
		}
		return nil
	})
	if err != nil {
		return Config{}, err
	}
	return c, nil
}

// VCSConfig 在同一条记录中读取工作区路径和工具偏好。
func (s *Store) VCSConfig(ctx context.Context, id string) (path, tool string, err error) {
	row := s.db.QueryRowContext(ctx, "SELECT path,vcs_tool FROM workspaces WHERE id=?", id)
	if err := row.Scan(&path, &tool); err != nil {
		return "", "", fmt.Errorf("读取工作区版本配置失败: %w", err)
	}
	return path, tool, nil
}

func (s *Store) SetVCSTool(ctx context.Context, id, tool string) error {
	result, err := s.db.ExecContext(
		ctx,
		"UPDATE workspaces SET vcs_tool=? WHERE id=?",
		tool,
		id,
	)
	if err != nil {
		return fmt.Errorf("保存版本工具偏好失败: %w", err)
	}
	return checkReference(result)
}
