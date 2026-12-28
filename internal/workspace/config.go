package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/google/uuid"

	"workbench/internal/store"
)

func (r *Registry) Config(ctx context.Context, id string) (store.Config, error) {
	return r.store.Config(ctx, id)
}

// Shell 在同一次引用读取中解析启动目录和配置，避免检查其他工作区的文件系统。
func (r *Registry) Shell(ctx context.Context, id string) (dir, shell string, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	refs, err := r.store.References(ctx)
	if err != nil {
		return "", "", err
	}
	for _, ref := range refs {
		if ref.ID != id {
			continue
		}
		if _, err := directory(ref.Path); err != nil {
			return "", "", fmt.Errorf("工作区目录不可用: %w", err)
		}
		cfg, err := r.Config(ctx, id)
		if err != nil {
			return "", "", err
		}
		if cfg.Shell == "" {
			cfg, err = r.AppShell(ctx)
			if err != nil {
				return "", "", err
			}
		}
		return ref.Path, cfg.Shell, nil
	}
	return "", "", errors.New("工作区不存在")
}

func (r *Registry) SaveConfig(ctx context.Context, id string, c store.Config) (store.Config, error) {
	if err := validateShell(c.Shell); err != nil {
		return store.Config{}, err
	}
	return r.store.SaveConfig(ctx, id, c)
}

func (r *Registry) AppShell(ctx context.Context) (store.Config, error) {
	return r.store.AppShell(ctx)
}

func (r *Registry) SaveAppSettings(ctx context.Context, update store.AppSettings) (store.AppSettings, error) {
	if update.AppShell != nil {
		if err := validateShell(update.AppShell.Shell); err != nil {
			return store.AppSettings{}, err
		}
	}
	return r.store.SaveAppSettings(ctx, update)
}

func validateShell(shell string) error {
	if shell != "" {
		if !filepath.IsAbs(shell) {
			return errors.New("请输入 Shell 的绝对路径")
		}
		info, err := os.Stat(shell)
		if err != nil {
			return fmt.Errorf("检查 Shell 路径失败: %w", err)
		}
		if !info.Mode().IsRegular() {
			return errors.New("Shell 必须是可执行的普通文件")
		}
		if _, err := exec.LookPath(shell); err != nil {
			return fmt.Errorf("Shell 不可执行: %w", err)
		}
	}
	return nil
}

func (r *Registry) Layout(ctx context.Context) (store.Layout, error) {
	l, err := r.store.Layout(ctx)
	if err != nil {
		return store.Layout{}, err
	}
	if err := validateLayout(l); err != nil {
		return store.Layout{}, fmt.Errorf("已保存的布局无效: %w", err)
	}
	return l, nil
}

func (r *Registry) SaveLayout(ctx context.Context, l store.Layout) error {
	if err := validateLayout(l); err != nil {
		return err
	}
	return r.store.SaveLayout(ctx, l)
}

func validateLayout(l store.Layout) error {
	if l.SidebarWidth < 160 || l.SidebarWidth > 640 {
		return errors.New("侧栏宽度超出范围")
	}
	if l.Views == nil {
		return errors.New("缺少工作区布局列表")
	}
	seen := make(map[string]bool, len(l.Views))
	for _, v := range l.Views {
		if seen[v.ID] {
			return errors.New("工作区布局重复")
		}
		seen[v.ID] = true
		if err := validateView(v); err != nil {
			return err
		}
	}
	return nil
}

func validateView(v store.View) error {
	if v.Tabs == nil {
		return errors.New("缺少标签列表")
	}
	targets := map[string]bool{}
	var hasPreview bool
	for _, tab := range v.Tabs {
		isScoped := validTarget(tab.Target, "config:") || validTarget(tab.Target, "group:")
		isConfig := tab.Target == "workspace" || tab.Target == "shell" || isScoped
		if !isConfig {
			isSession := IsTerminalTarget(tab.Target) || validTarget(tab.Target, "service:")
			canPin := isSession || tab.Target == "vcs"
			if !tab.IsPinned || !canPin {
				return errors.New("无效的标签")
			}
		}
		// Wails 会把位置传给 JavaScript，避免保存无法精确还原的整数。
		const maxSafeInteger = 1<<53 - 1
		invalidScroll := tab.ScrollTop < 0 || int64(tab.ScrollTop) > maxSafeInteger
		if targets[tab.Target] || invalidScroll {
			return errors.New("无效的标签布局")
		}
		targets[tab.Target] = true
		if !tab.IsPinned {
			if hasPreview {
				return errors.New("配置预览标签重复")
			}
			hasPreview = true
		}
	}
	if len(v.Tabs) == 0 && v.Active == "" {
		return nil
	}
	if !targets[v.Active] {
		return errors.New("当前标签不存在")
	}
	return nil
}

// IsTerminalTarget 校验终端标签的持久标识。进程的运行标识不进入布局。
func IsTerminalTarget(target string) bool {
	return validTarget(target, "terminal:")
}

func validTarget(target, prefix string) bool {
	raw, ok := strings.CutPrefix(target, prefix)
	if !ok {
		return false
	}
	id, err := uuid.Parse(raw)
	if err != nil || id.String() != raw {
		return false
	}
	return id.Version() == 4 && id.Variant() == uuid.RFC4122
}
