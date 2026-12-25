package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"workbench/internal/store"
)

func (r *Registry) Config(ctx context.Context, id string) (store.Config, error) {
	return r.store.Config(ctx, id)
}

func (r *Registry) SaveConfig(ctx context.Context, id string, c store.Config) (store.Config, error) {
	if c.Shell != "" {
		if !filepath.IsAbs(c.Shell) {
			return store.Config{}, errors.New("请输入 Shell 的绝对路径")
		}
		info, err := os.Stat(c.Shell)
		if err != nil {
			return store.Config{}, fmt.Errorf("检查 Shell 路径失败: %w", err)
		}
		if !info.Mode().IsRegular() {
			return store.Config{}, errors.New("Shell 必须是可执行的普通文件")
		}
		if _, err := exec.LookPath(c.Shell); err != nil {
			return store.Config{}, fmt.Errorf("Shell 不可执行: %w", err)
		}
	}
	return r.store.SaveConfig(ctx, id, c)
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
		if tab.Target != "workspace" && tab.Target != "shell" {
			return errors.New("无效的配置项")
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
