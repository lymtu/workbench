package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// 布尔字段沿用界面和配置文件中的选项名。
type Services struct {
	Version     int64       `json:"version"`
	Environment Environment `json:"environment"`
	Services    []Service   `json:"services"`
	Groups      []Group     `json:"groups"`
}

type Service struct {
	ID           string      `json:"id"`
	Command      string      `json:"command"`
	Dir          string      `json:"dir"`
	Shell        string      `json:"shell"`
	Environment  Environment `json:"environment"`
	AutoRestart  bool        `json:"autoRestart"`
	MaxRetries   int         `json:"maxRetries"`
	RetrySeconds int         `json:"retrySeconds"`
	SaveLogs     bool        `json:"saveLogs"`
}

type Environment struct {
	Files     []string   `json:"files"`
	Variables []Variable `json:"variables"`
}

type Variable struct {
	Name      string `json:"name"`
	Value     string `json:"value"`
	Sensitive bool   `json:"sensitive"`
	IsSet     bool   `json:"isSet"`
	SecretRef string `json:"-"`
}

func (s *Store) AppShell(ctx context.Context) (Config, error) {
	var c Config
	err := s.db.QueryRowContext(ctx, "SELECT version,shell FROM app_shell WHERE id=1").Scan(&c.Version, &c.Shell)
	if err != nil {
		return Config{}, fmt.Errorf("读取应用 Shell 失败: %w", err)
	}
	return c, nil
}

func (s *Store) SaveAppShell(ctx context.Context, c Config) (Config, error) {
	row := s.db.QueryRowContext(
		ctx,
		"UPDATE app_shell SET version=version+1,shell=? WHERE id=1 AND version=? RETURNING version",
		c.Shell,
		c.Version,
	)
	if err := row.Scan(&c.Version); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Config{}, errors.New("应用 Shell 已变更，请重新加载")
		}
		return Config{}, fmt.Errorf("保存应用 Shell 失败: %w", err)
	}
	return c, nil
}

func (s *Store) Services(ctx context.Context, id string) (Services, error) {
	cfg := Services{Services: []Service{}, Groups: []Group{}}
	err := s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		row := tx.QueryRowContext(ctx, "SELECT services_version FROM workspaces WHERE id=?", id)
		if err := row.Scan(&cfg.Version); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT id,command,dir,shell,auto_restart,max_retries,retry_seconds,save_logs
 FROM services WHERE workspace=? ORDER BY rowid`, id)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var v Service
			if err := rows.Scan(
				&v.ID,
				&v.Command,
				&v.Dir,
				&v.Shell,
				&v.AutoRestart,
				&v.MaxRetries,
				&v.RetrySeconds,
				&v.SaveLogs,
			); err != nil {
				return err
			}
			cfg.Services = append(cfg.Services, v)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		envs := map[string]*Environment{"": &cfg.Environment}
		for i, v := range cfg.Services {
			envs[v.ID] = &cfg.Services[i].Environment
		}
		for _, env := range envs {
			env.Files = []string{}
			env.Variables = []Variable{}
		}
		rows, err = tx.QueryContext(ctx, `SELECT coalesce(service,''),file,name,value,secret
 FROM environment WHERE workspace=? ORDER BY rowid`, id)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var scope, file string
			var v Variable
			if err := rows.Scan(
				&scope,
				&file,
				&v.Name,
				&v.Value,
				&v.SecretRef,
			); err != nil {
				return err
			}
			env := envs[scope]
			if env == nil {
				return errors.New("环境变量引用的服务不存在")
			}
			if file != "" {
				env.Files = append(env.Files, file)
				continue
			}
			v.Sensitive = v.SecretRef != ""
			v.IsSet = v.Sensitive
			env.Variables = append(env.Variables, v)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		return cfg.readGroups(ctx, tx, id)
	})
	if err != nil {
		return Services{}, fmt.Errorf("读取服务配置失败: %w", err)
	}
	return cfg, nil
}

func (s *Store) SaveServices(ctx context.Context, ref Reference, cfg Services) error {
	id := ref.ID
	err := s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		row := tx.QueryRowContext(
			ctx,
			`UPDATE workspaces SET services_version=services_version+1 WHERE id=? AND path=? AND services_version=?
 RETURNING services_version`,
			id,
			ref.Path,
			cfg.Version,
		)
		if err := row.Scan(&cfg.Version); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return errors.New("工作区已移除、重新定位或服务配置已变更，请重新加载")
			}
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM environment WHERE workspace=?", id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM services WHERE workspace=?", id); err != nil {
			return err
		}
		w := environmentWriter{tx: tx, workspace: id}
		if err := w.insert(ctx, "", cfg.Environment); err != nil {
			return err
		}
		for _, v := range cfg.Services {
			_, err := tx.ExecContext(
				ctx,
				`INSERT INTO services(workspace,id,command,dir,shell,auto_restart,max_retries,retry_seconds,save_logs)
 VALUES(?,?,?,?,?,?,?,?,?)`,
				id,
				v.ID,
				v.Command,
				v.Dir,
				v.Shell,
				v.AutoRestart,
				v.MaxRetries,
				v.RetrySeconds,
				v.SaveLogs,
			)
			if err != nil {
				return err
			}
			if err := w.insert(ctx, v.ID, v.Environment); err != nil {
				return err
			}
		}
		if err := cfg.writeGroups(ctx, tx, id); err != nil {
			return err
		}
		layout, err := readLayout(tx.QueryRowContext(ctx, "SELECT data FROM layout WHERE id=1"))
		if err != nil {
			return err
		}
		changed, err := pruneServiceTabs(ctx, tx, &layout)
		if err != nil || !changed {
			return err
		}
		return writeLayout(ctx, tx, layout)
	})
	if err != nil {
		return fmt.Errorf("保存服务配置失败: %w", err)
	}
	return nil
}

type environmentWriter struct {
	tx        *sql.Tx
	workspace string
}

func (w environmentWriter) insert(ctx context.Context, service string, env Environment) error {
	for _, file := range env.Files {
		_, err := w.tx.ExecContext(
			ctx,
			"INSERT INTO environment(workspace,service,file) VALUES(?,nullif(?,''),?)",
			w.workspace,
			service,
			file,
		)
		if err != nil {
			return err
		}
	}
	for _, v := range env.Variables {
		if v.Sensitive != (v.SecretRef != "") || (v.Sensitive && v.Value != "") {
			return errors.New("敏感变量尚未安全保存")
		}
		_, err := w.tx.ExecContext(
			ctx,
			"INSERT INTO environment(workspace,service,name,value,secret) VALUES(?,nullif(?,''),?,?,?)",
			w.workspace,
			service,
			v.Name,
			v.Value,
			v.SecretRef,
		)
		if err != nil {
			return err
		}
	}
	return nil
}
