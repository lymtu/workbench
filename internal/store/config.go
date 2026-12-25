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
