package desktop

import (
	"context"
	"fmt"
	"sync/atomic"

	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workbench"
	"workbench/internal/workspace"
)

type Options struct {
	ChooseFile func() (string, error)
	Logs       *workbench.Logs
	Windows    *Windows
	Changed    func(service.Change)
	Warning    func(error)
}

type WorkspaceService struct {
	logs            *workbench.Logs
	windows         *Windows
	reads           atomic.Uint64
	warning         func(error)
	sessions        *workbench.Sessions
	confirm         func(context.Context, Prompt) bool
	guard           *QuitGuard
	registry        *workspace.Registry
	chooseDirectory func() (string, error)
	chooseFile      func() (string, error)
}

func New(
	registry *workspace.Registry,
	chooseDirectory func() (string, error),
	guard *QuitGuard,
	confirm func(context.Context, Prompt) bool,
	options Options,
) *WorkspaceService {
	return &WorkspaceService{
		registry:        registry,
		windows:         options.Windows,
		chooseDirectory: chooseDirectory,
		chooseFile:      options.ChooseFile,
		guard:           guard,
		sessions:        workbench.NewSessions(registry, options.Changed, options.Logs),
		logs:            options.Logs,
		confirm:         confirm,
		warning:         options.Warning,
	}
}

type Workspace struct {
	ID          string `json:"id"`
	Path        string `json:"path"`
	Name        string `json:"name"`
	IsAvailable bool   `json:"available"`
}

func (s *WorkspaceService) List(ctx context.Context) ([]Workspace, error) {
	entries, err := s.registry.List(ctx)
	if err != nil {
		return nil, err
	}
	result := make([]Workspace, len(entries))
	for i, e := range entries {
		result[i] = Workspace(e)
	}
	return result, nil
}

func (s *WorkspaceService) ChooseFile() (string, error) {
	path, err := s.chooseFile()
	if err != nil {
		return "", fmt.Errorf("选择文件失败: %w", err)
	}
	return path, nil
}

func (s *WorkspaceService) Add(ctx context.Context) (*Workspace, error) {
	return s.selectDirectory(ctx, s.registry.Add)
}

func (s *WorkspaceService) Relocate(ctx context.Context, id string) (*Workspace, error) {
	return s.selectDirectory(ctx, func(ctx context.Context, path string) (workspace.Entry, error) {
		return s.registry.Relocate(ctx, id, path)
	})
}

func (s *WorkspaceService) selectDirectory(
	ctx context.Context,
	save func(context.Context, string) (workspace.Entry, error),
) (*Workspace, error) {
	path, err := s.chooseDirectory()
	if err != nil {
		return nil, fmt.Errorf("选择目录失败: %w", err)
	}
	if path == "" {
		return nil, nil
	}
	entry, err := save(ctx, path)
	if err != nil {
		return nil, err
	}
	s.notifyPanel()
	result := Workspace(entry)
	return &result, nil
}

func (s *WorkspaceService) Remove(ctx context.Context, id string, runIDs []string) error {
	if err := s.sessions.Remove(ctx, id, runIDs); err != nil {
		return err
	}
	s.notifyPanel()
	s.cleanup(ctx)
	return nil
}

type Config store.Config
type Layout store.Layout

func (s *WorkspaceService) Config(ctx context.Context, id string) (Config, error) {
	c, err := s.registry.Config(ctx, id)
	return Config(c), err
}

func (s *WorkspaceService) SaveConfig(ctx context.Context, id string, c Config) (Config, error) {
	saved, err := s.registry.SaveConfig(ctx, id, store.Config(c))
	return Config(saved), err
}

func (s *WorkspaceService) Layout(ctx context.Context) (Layout, error) {
	l, err := s.registry.Layout(ctx)
	return Layout(l), err
}

func (s *WorkspaceService) SaveLayout(ctx context.Context, l Layout) error {
	return s.registry.SaveLayout(ctx, store.Layout(l))
}
