package workspace

import (
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"github.com/joho/godotenv"

	"workbench/internal/store"
)

// Launch 仅供启动 PTY，Env 含敏感值，不能交给界面或诊断日志。
type Launch struct {
	Dir, Shell, Command      string
	Env, Warnings            []string
	AutoRestart, SaveLogs    bool
	MaxRetries, RetrySeconds int
}

func resolvePath(base, path string) string {
	if path == "" {
		return base
	}
	if filepath.IsAbs(path) {
		return path
	}
	// 交由文件系统解析符号链接之后的 ..，不能先做词法化简。
	return base + string(filepath.Separator) + path
}

func serviceDir(root, path string) (string, error) {
	dir, err := filepath.EvalSymlinks(resolvePath(root, path))
	if err != nil {
		return "", fmt.Errorf("解析服务工作目录失败: %w", err)
	}
	if _, err := directory(dir); err != nil {
		return "", fmt.Errorf("服务工作目录不可用: %w", err)
	}
	return dir, nil
}

func (r *Registry) ResolveService(ctx context.Context, id, serviceID string) (Launch, error) {
	r.secretMu.RLock()
	defer r.secretMu.RUnlock()

	root, shell, err := r.Shell(ctx, id)
	if err != nil {
		return Launch{}, err
	}
	cfg, err := r.store.Services(ctx, id)
	if err != nil {
		return Launch{}, err
	}
	i := slices.IndexFunc(cfg.Services, func(s store.Service) bool { return s.ID == serviceID })
	if i < 0 {
		return Launch{}, errors.New("服务不存在")
	}
	svc := cfg.Services[i]
	dir, err := serviceDir(root, svc.Dir)
	if err != nil {
		return Launch{}, err
	}
	if svc.Shell != "" {
		shell = svc.Shell
	}
	if shell == "" {
		shell = os.Getenv("SHELL")
	}
	if shell == "" {
		shell = "/bin/zsh"
	}
	if err := validateShell(shell); err != nil {
		return Launch{}, err
	}

	env := launchEnv{values: map[string]store.Variable{}, warnings: []string{}}
	if err := env.apply(ctx, root, cfg.Environment); err != nil {
		return Launch{}, err
	}
	if err := env.apply(ctx, dir, svc.Environment); err != nil {
		return Launch{}, err
	}
	values, err := env.resolve(ctx, r.secrets)
	if err != nil {
		return Launch{}, err
	}
	return Launch{
		Dir: dir, Shell: shell, Command: svc.Command,
		Env: values, Warnings: env.warnings, SaveLogs: svc.SaveLogs,
		AutoRestart: svc.AutoRestart, MaxRetries: svc.MaxRetries, RetrySeconds: svc.RetrySeconds,
	}, nil
}

// PTY 继承进程环境并设置 PWD 和 TERM，这里只提供覆盖值。
type launchEnv struct {
	values   map[string]store.Variable
	warnings []string
}

func (e *launchEnv) apply(ctx context.Context, base string, env store.Environment) error {
	for _, file := range env.Files {
		if err := ctx.Err(); err != nil {
			return err
		}
		path := resolvePath(base, file)
		values, err := readEnvFile(path)
		if err != nil {
			e.warnings = append(e.warnings, fmt.Sprintf("已跳过环境变量文件 %s：%v", path, err))
			continue
		}
		for name, value := range values {
			e.values[name] = store.Variable{Name: name, Value: value}
		}
	}
	for _, v := range env.Variables {
		e.values[v.Name] = v
	}
	return ctx.Err()
}

func (e *launchEnv) resolve(ctx context.Context, secrets credentialStore) ([]string, error) {
	values := make([]string, 0, len(e.values))
	for _, name := range slices.Sorted(maps.Keys(e.values)) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		v := e.values[name]
		if v.Sensitive {
			value, err := secrets.Read(v.SecretRef)
			if err != nil {
				return nil, fmt.Errorf("无法读取敏感变量 %s，请重新授权或填写: %w", name, err)
			}
			if value == "" || strings.ContainsRune(value, 0) {
				return nil, fmt.Errorf("请重新填写敏感变量 %s", name)
			}
			v.Value = value
		}
		values = append(values, name+"="+v.Value)
	}
	return values, ctx.Err()
}

func readEnvFile(path string) (map[string]string, error) {
	// O_NONBLOCK 避免打开命名管道时一直等待写入者。
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("需要普通文件")
	}
	const maxSize = 1 << 20
	data, err := io.ReadAll(io.LimitReader(f, maxSize+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxSize {
		return nil, errors.New("文件超过 1 MiB")
	}
	// 解析器的错误可能包含原文，不能出现在警告中。
	values, err := godotenv.UnmarshalBytes(data)
	if err != nil {
		return nil, errors.New("文件格式错误")
	}
	for name, value := range values {
		invalidName := name == "" || strings.ContainsRune(name, 0)
		if invalidName || strings.ContainsRune(value, 0) {
			return nil, errors.New("变量名或值无效")
		}
	}
	return values, nil
}
