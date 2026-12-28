package workbench

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"workbench/internal/logstore"
	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workspace"
)

type LogOptions struct {
	DataDir        string
	WriteWarning   func(error)
	CleanupChanged func(string)
}

type Logs struct {
	db      *store.Store
	files   *logstore.Store
	options LogOptions
	// 序列化设置写入、应用和清理，避免旧策略晚于新策略生效。
	mu      sync.Mutex
	warning string
}

func OpenLogs(ctx context.Context, db *store.Store, options LogOptions) (*Logs, error) {
	c, err := db.LogLimits(ctx)
	if err != nil {
		return nil, err
	}
	limits := policy(c)
	if err := limits.Validate(); err != nil {
		return nil, err
	}
	l := &Logs{db: db, files: logstore.New(options.DataDir, limits), options: options}
	l.warning = l.cleanup(ctx, limits, true)
	return l, nil
}

func policy(c store.LogLimits) logstore.Limits {
	return logstore.Limits{Days: c.Days, MaxMB: c.MaxMB}
}

func (l *Logs) Close() { l.files.Close() }

func (l *Logs) start(key service.Key) func([]byte) {
	return l.files.Start(key.WorkspaceID, key.ID, l.options.WriteWarning)
}

func (l *Logs) Tail(ctx context.Context, id, serviceID string) (string, error) {
	cfg, err := l.db.Services(ctx, id)
	if err != nil {
		return "", err
	}
	for _, s := range cfg.Services {
		if s.ID == serviceID {
			return l.files.Tail(id, serviceID)
		}
	}
	return "", errors.New("服务不存在")
}

func (l *Logs) Limits(ctx context.Context) (store.LogLimits, error) {
	return l.db.LogLimits(ctx)
}

// SaveAppSettings 在提交包含日志限制的设置时，与日志清理串行执行。
func SaveAppSettings(
	ctx context.Context,
	registry *workspace.Registry,
	logs *Logs,
	update store.AppSettings,
) (store.AppSettings, error) {
	if update.LogLimits == nil {
		return registry.SaveAppSettings(ctx, update)
	}
	limits := policy(*update.LogLimits)
	if err := limits.Validate(); err != nil {
		return store.AppSettings{}, err
	}
	logs.mu.Lock()
	defer logs.mu.Unlock()
	saved, err := registry.SaveAppSettings(ctx, update)
	if err != nil {
		return store.AppSettings{}, err
	}
	// 设置已经提交。清理警告另行报告，不让界面以旧版本重放保存。
	logs.publish(logs.cleanup(context.WithoutCancel(ctx), limits, true))
	return saved, nil
}

func (l *Logs) Warning() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.warning
}

func (l *Logs) Cleanup(ctx context.Context, applyLimits bool) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	c, err := l.db.LogLimits(ctx)
	if err != nil {
		return l.publish("服务日志待清理：" + err.Error())
	}
	return l.publish(l.cleanup(ctx, policy(c), applyLimits || l.warning != ""))
}

func (l *Logs) publish(warning string) string {
	if warning != l.warning {
		l.warning = warning
		if l.options.CleanupChanged != nil {
			l.options.CleanupChanged(warning)
		}
	}
	return warning
}

func (l *Logs) cleanup(ctx context.Context, limits logstore.Limits, applyLimits bool) string {
	err := l.removePending(ctx)
	if applyLimits {
		err = errors.Join(err, l.files.SetLimits(limits))
	}
	if err != nil {
		return fmt.Sprintf("服务日志待清理：%v", err)
	}
	return ""
}

func (l *Logs) removePending(ctx context.Context) error {
	jobs, err := l.db.PendingLogs(ctx)
	if err != nil {
		return err
	}
	var failed error
	for _, job := range jobs {
		if err := ctx.Err(); err != nil {
			return errors.Join(failed, err)
		}
		if job.ServiceID == "" {
			err = l.files.RemoveWorkspace(job.WorkspaceID)
		} else {
			err = l.files.RemoveService(job.WorkspaceID, job.ServiceID)
		}
		if err == nil {
			err = l.db.FinishLogRemoval(ctx, job)
		}
		if err != nil {
			failed = err
		}
	}
	return failed
}
