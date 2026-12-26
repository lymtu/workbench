// Package workbench coordinates terminal lifetimes with workspace references.
package workbench

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"workbench/internal/service"
	"workbench/internal/terminal"
	"workbench/internal/workspace"
)

type tab struct {
	workspace string
	target    string
}

type Task interface {
	ID() string
	Title() string
	Stop(context.Context) error
}

type Session interface {
	Task
	Busy() bool
	Done() <-chan struct{}
	Write(context.Context, []byte) error
	Read(context.Context, uint64) (uint64, []byte, error)
	Resize(cols, rows int) error
}

// Sessions 串行化启动、停止和移除。对话框和流读写不持有生命周期锁。
type Sessions struct {
	registry   *workspace.Registry
	services   *service.Manager
	saving     map[string]bool
	mu         sync.Mutex
	isQuitting bool
	tabs       map[tab]Session
}

func NewSessions(registry *workspace.Registry, notify func(service.Change), logs *Logs) *Sessions {
	var startLog func(service.Key) func([]byte)
	if logs != nil {
		startLog = logs.start
	}
	return &Sessions{
		registry: registry,
		tabs:     map[tab]Session{},
		services: service.New(registry.ResolveService, notify, startLog),
		saving:   map[string]bool{},
	}
}

func (s *Sessions) Open(ctx context.Context, id, target string) (Session, error) {
	if !workspace.IsTerminalTarget(target) {
		return nil, errors.New("无效的终端标签")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.isQuitting {
		return nil, errors.New("正在退出工作台")
	}
	key := tab{workspace: id, target: target}
	if session := s.tabs[key]; session != nil {
		return session, nil
	}
	dir, shell, err := s.registry.Shell(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	session, err := terminal.Start(terminal.Options{Dir: dir, Shell: shell})
	if err != nil {
		return nil, fmt.Errorf("启动终端失败: %w", err)
	}
	s.tabs[key] = session
	return session, nil
}

func (s *Sessions) Lookup(runID string) (Session, error) {
	if session := s.services.Lookup(runID); session != nil {
		return session, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, session := range s.tabs {
		if session.ID() == runID {
			return session, nil
		}
	}
	return nil, errors.New("终端会话已失效")
}

func (s *Sessions) Close(
	ctx context.Context,
	id, target, runID string,
	confirm func() bool,
) (bool, error) {
	key := tab{workspace: id, target: target}
	s.mu.Lock()
	session := s.tabs[key]
	s.mu.Unlock()
	if session == nil || session.ID() != runID {
		return false, errors.New("终端会话已失效")
	}
	if session.Busy() && !confirm() {
		return false, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if current := s.tabs[key]; current == nil || current.ID() != runID {
		return false, errors.New("终端会话已更改")
	}
	if err := stop(ctx, session); err != nil {
		return false, err
	}
	delete(s.tabs, key)
	return true, nil
}

func (s *Sessions) Running(id string) []Task {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.tasks(id, false)
}

func (s *Sessions) tasks(id string, includeFinished bool) []Task {
	result := []Task{}
	for key, session := range s.tabs {
		if id != "" && id != key.workspace {
			continue
		}
		select {
		case <-session.Done():
			if !includeFinished {
				continue
			}
		default:
		}
		result = append(result, session)
	}
	for _, task := range s.services.Tasks(id) {
		result = append(result, task)
	}
	return result
}

func (s *Sessions) Remove(ctx context.Context, id string, confirmed []string) error {
	if id == "" {
		return errors.New("工作区标识为空")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.saving[id] {
		return errors.New("请等待服务配置保存完成")
	}
	if err := s.stopConfirmed(ctx, id, confirmed); err != nil {
		return err
	}
	if err := s.registry.Remove(ctx, id); err != nil {
		return err
	}
	s.services.Forget(id, nil)
	for key := range s.tabs {
		if key.workspace == id {
			delete(s.tabs, key)
		}
	}
	return nil
}

func (s *Sessions) Quit(ctx context.Context, confirmed []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.saving) > 0 {
		return errors.New("请等待服务配置保存完成")
	}
	if err := s.stopConfirmed(ctx, "", confirmed); err != nil {
		return err
	}
	s.isQuitting = true
	clear(s.tabs)
	s.services.Forget("", nil)
	return nil
}

func (s *Sessions) stopConfirmed(ctx context.Context, id string, confirmed []string) error {
	current := s.tasks(id, false)
	if len(current) != len(confirmed) {
		return errors.New("任务列表已更改，请重新确认")
	}
	for _, session := range current {
		if !slices.Contains(confirmed, session.ID()) {
			return errors.New("任务列表已更改，请重新确认")
		}
	}
	var group sync.WaitGroup
	// 连已退出会话也检查一次，避免进程等待错误被忽略。
	tasks := s.tasks(id, true)
	errs := make(chan error, len(tasks))
	for _, session := range tasks {
		group.Go(func() {
			if err := stop(ctx, session); err != nil {
				errs <- err
			}
		})
	}
	group.Wait()
	close(errs)
	failures := []error{}
	for err := range errs {
		failures = append(failures, err)
	}
	return errors.Join(failures...)
}

func stop(ctx context.Context, session Task) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := session.Stop(ctx); err != nil {
		return fmt.Errorf("停止任务 %s 失败: %w", session.Title(), err)
	}
	return nil
}
