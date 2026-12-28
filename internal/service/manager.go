// Package service owns the single live process and retry policy of each service.
package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"sync"
	"time"

	"workbench/internal/terminal"
	"workbench/internal/workspace"
)

type Key struct {
	WorkspaceID string
	ID          string
}

type State struct {
	ID       string   `json:"id"`
	RunID    string   `json:"runId"`
	RunStart uint64   `json:"runStart"`
	Title    string   `json:"title"`
	Status   string   `json:"status"`
	Error    string   `json:"error"`
	ExitCode *int     `json:"exitCode"`
	Retries  int      `json:"retries"`
	Warnings []string `json:"warnings"`
}

type Snapshot struct {
	Version uint64  `json:"version"`
	States  []State `json:"states"`
}

type Change struct {
	WorkspaceID string `json:"workspaceId"`
	Version     uint64 `json:"version"`
}

type Manager struct {
	mu       sync.Mutex
	entries  map[Key]*entry
	version  uint64
	notify   func(Change)
	startLog func(Key) func([]byte)
	resolve  func(context.Context, string, string) (workspace.Launch, error)
}

type entry struct {
	groups  map[string]bool
	waiters []chan error
	state   State
	session *terminal.Session
	// 非空时表示待确认的托管任务，包括启动和重试间隔。
	taskID   string
	cancel   context.CancelFunc
	timer    *time.Timer
	stopping *shutdown
	next     *request
}

type request struct {
	ctx    context.Context
	result chan error
}

type shutdown struct {
	done chan struct{}
	err  error
}

func New(
	resolve func(context.Context, string, string) (workspace.Launch, error),
	notify func(Change),
	startLog func(Key) func([]byte),
) *Manager {
	return &Manager{entries: map[Key]*entry{}, resolve: resolve, notify: notify, startLog: startLog}
}

func (m *Manager) changed(key Key) {
	m.version++
	if m.notify != nil {
		go m.notify(Change{WorkspaceID: key.WorkspaceID, Version: m.version})
	}
}

func (m *Manager) Snapshot(id string) Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	snapshot := Snapshot{Version: m.version, States: []State{}}
	for key, e := range m.entries {
		if key.WorkspaceID == id {
			snapshot.States = append(snapshot.States, e.state)
		}
	}
	return snapshot
}

func (m *Manager) Lookup(runID string) *terminal.Session {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, e := range m.entries {
		if e.session != nil && e.session.ID() == runID {
			return e.session
		}
	}
	return nil
}

// Start 在调用方解除工作区操作互斥前占位，随后在锁外解析目录和凭据。
func (m *Manager) Start(ctx context.Context, key Key, restart bool) <-chan error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.start(ctx, key, restart)
}

func (m *Manager) start(ctx context.Context, key Key, restart bool) <-chan error {
	r := &request{ctx: ctx, result: make(chan error, 1)}
	e := m.entries[key]
	if e == nil {
		e = &entry{
			groups:  map[string]bool{},
			waiters: []chan error{},
			state:   State{ID: key.ID, Warnings: []string{}},
		}
		m.entries[key] = e
	}
	switch {
	case e.stopping != nil:
		r.result <- errors.New("服务正在停止")
	case e.taskID == "":
		e.state.Retries = 0
		m.begin(key, e, r)
	case restart:
		e.next = r
		m.stop(key, e)
	default:
		r.result <- nil
	}
	return r.result
}

func (m *Manager) begin(key Key, e *entry, r *request) {
	ctx, cancel := context.WithCancel(r.ctx)
	e.cancel = cancel
	e.taskID = rand.Text()
	e.state.Status = "starting"
	e.state.ExitCode = nil
	e.state.Error = ""
	e.state.Warnings = []string{}
	m.changed(key)
	go m.launch(ctx, key, r)
}

func (m *Manager) launch(ctx context.Context, key Key, r *request) {
	m.mu.Lock()
	previous := m.entries[key].session
	m.mu.Unlock()
	cfg, err := m.resolve(ctx, key.WorkspaceID, key.ID)
	var session *terminal.Session
	if err == nil {
		err = ctx.Err()
	}
	if err == nil {
		var startLog func() func([]byte)
		if cfg.SaveLogs && m.startLog != nil {
			startLog = func() func([]byte) { return m.startLog(key) }
		}
		session, err = terminal.Start(terminal.Options{
			Dir: cfg.Dir, Shell: cfg.Shell, Args: []string{"-c", cfg.Command}, Env: cfg.Env,
			Previous: previous, IsService: true, StartLog: startLog,
		})
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.entries[key]
	finish := func(err error) {
		r.result <- err
		for _, waiter := range e.waiters {
			waiter <- err
		}
		e.waiters = []chan error{}
	}
	e.cancel()
	e.cancel = nil
	if cfg.Command != "" {
		e.state.Title = cfg.Command
	}
	e.state.Warnings = append([]string{}, cfg.Warnings...)
	if err != nil {
		finish(err)
		if e.stopping != nil {
			m.stopped(key, e)
			return
		}
		e.taskID = ""
		e.state.Status = "failed"
		e.state.Error = err.Error()
		m.changed(key)
		return
	}
	e.session = session
	e.state.RunID = session.ID()
	e.state.RunStart = session.RunStart()
	if e.stopping != nil {
		finish(context.Canceled)
		go m.terminate(key, session)
		return
	}
	e.state.Status = "running"
	e.taskID = session.ID()
	m.changed(key)
	finish(nil)
	cfg.Env = []string{}
	go m.wait(
		key,
		session,
		cfg,
		e.taskID,
	)
}

func (m *Manager) wait(key Key, session *terminal.Session, cfg workspace.Launch, token string) {
	<-session.Done()
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.entries[key]
	// 手动停止由 terminate 收尾。忽略已经被替换的旧进程。
	if e == nil || e.session != session {
		return
	}
	if e.stopping != nil || e.taskID != token {
		return
	}
	code := session.ExitCode()
	e.state.ExitCode = &code
	e.state.Status = "stopped"
	e.taskID = ""
	if code != 0 && cfg.Command != "" {
		e.state.Status = "failed"
		e.state.Error = fmt.Sprintf("命令退出码 %d（%s，%s）", code, cfg.Shell, cfg.Dir)
		if cfg.AutoRestart && e.state.Retries < cfg.MaxRetries {
			m.schedule(key, e, time.Duration(cfg.RetrySeconds)*time.Second)
		}
	}
	m.changed(key)
}

func (m *Manager) schedule(key Key, e *entry, delay time.Duration) {
	e.state.Status = "retrying"
	e.taskID = rand.Text()
	token := e.taskID
	e.timer = time.AfterFunc(delay, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if e.taskID != token {
			return
		}
		e.timer = nil
		e.state.Retries++
		m.begin(key, e, &request{ctx: context.Background(), result: make(chan error, 1)})
	})
}

func (m *Manager) Stop(ctx context.Context, key Key) error {
	m.mu.Lock()
	stopping := m.requestStop(key)
	m.mu.Unlock()
	return stopping.wait(ctx)
}

func (m *Manager) requestStop(key Key) *shutdown {
	e := m.entries[key]
	if e == nil || e.taskID == "" {
		return nil
	}
	if e.next != nil {
		e.next.result <- context.Canceled
		e.next = nil
	}
	return m.stop(key, e)
}

func (s *shutdown) wait(ctx context.Context) error {
	if s == nil {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.done:
		return s.err
	}
}

func (m *Manager) stop(key Key, e *entry) *shutdown {
	if e.stopping != nil {
		return e.stopping
	}
	stopping := &shutdown{done: make(chan struct{})}
	e.stopping = stopping
	e.state.Status = "stopping"
	e.taskID = rand.Text()
	m.changed(key)
	switch {
	case e.timer != nil:
		e.timer.Stop()
		e.timer = nil
		m.stopped(key, e)
	case e.cancel != nil:
		e.cancel()
	default:
		go m.terminate(key, e.session)
	}
	return stopping
}

func (m *Manager) terminate(key Key, session *terminal.Session) {
	// 启动请求即使已取消，仍须回收抢先创建的进程。
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := session.Stop(ctx)
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.entries[key]
	if err != nil {
		e.state.Status = "running"
		e.state.Error = err.Error()
		e.stopping.err = err
		go m.wait(
			key,
			session,
			workspace.Launch{},
			e.taskID,
		)
		close(e.stopping.done)
		e.stopping = nil
		if e.next != nil {
			e.next.result <- err
			e.next = nil
		}
		m.changed(key)
		return
	}
	code := session.ExitCode()
	e.state.ExitCode = &code
	m.stopped(key, e)
}

func (m *Manager) stopped(key Key, e *entry) {
	close(e.stopping.done)
	e.stopping = nil
	e.taskID = ""
	e.state.Status = "stopped"
	e.state.Error = ""
	m.changed(key)
	if e.next != nil {
		r := e.next
		e.next = nil
		e.state.Retries = 0
		m.begin(key, e, r)
	}
}

// Task 是确认时的只读快照。
type Task struct {
	id    string
	title string
}

func (t Task) ID() string    { return t.id }
func (t Task) Title() string { return t.title }

func (e *entry) taskTitle() string {
	if e.state.Title == "" {
		return "服务启动中"
	}
	return e.state.Title
}

// activeKeys 由持锁的调用方使用，空工作区 ID 表示全部工作区。
func (m *Manager) activeKeys(id string) []Key {
	keys := []Key{}
	for key, e := range m.entries {
		if id != "" && key.WorkspaceID != id {
			continue
		}
		if e.taskID != "" {
			keys = append(keys, key)
		}
	}
	return keys
}

func (m *Manager) Tasks(id string) []Task {
	m.mu.Lock()
	defer m.mu.Unlock()
	keys := m.activeKeys(id)
	tasks := make([]Task, 0, len(keys))
	for _, key := range keys {
		e := m.entries[key]
		tasks = append(tasks, Task{id: e.taskID, title: e.taskTitle()})
	}
	return tasks
}

// PendingStop 只等待已登记的停止结果，取消等待不会撤销停止。
type PendingStop struct {
	title    string
	stopping *shutdown
}

func (p PendingStop) Title() string                  { return p.title }
func (p PendingStop) Wait(ctx context.Context) error { return p.stopping.wait(ctx) }

// StopConfirmed 在同一把锁内核对整批任务并登记停止，防止重试或重启在两步之间替换任务。
// id 为空时核对全部工作区。调用方在返回后分别等待各项结果。
func (m *Manager) StopConfirmed(id string, confirmed map[string]struct{}) ([]PendingStop, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	keys := m.activeKeys(id)
	if len(keys) != len(confirmed) {
		return nil, errors.New("任务列表已更改，请重新确认")
	}
	for _, key := range keys {
		if _, ok := confirmed[m.entries[key].taskID]; !ok {
			return nil, errors.New("任务列表已更改，请重新确认")
		}
	}

	pending := make([]PendingStop, 0, len(keys))
	for _, key := range keys {
		pending = append(pending, PendingStop{
			title:    m.entries[key].taskTitle(),
			stopping: m.requestStop(key),
		})
	}
	return pending, nil
}

// CheckRemoval 和 Forget 之间由工作区层禁止新启动，避免删除运行中服务的配置。
func (m *Manager) CheckRemoval(id string, keep map[string]bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, e := range m.entries {
		if key.WorkspaceID != id || keep[key.ID] {
			continue
		}
		if e.taskID != "" {
			return errors.New("请先停止要删除的服务")
		}
	}
	return nil
}

func (m *Manager) Forget(id string, keep map[string]bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, e := range m.entries {
		if id != "" && key.WorkspaceID != id {
			continue
		}
		if !keep[key.ID] && e.taskID == "" {
			delete(m.entries, key)
			m.changed(key)
		}
	}
}
