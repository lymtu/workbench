// Package logstore 在应用数据目录下隔离、轮转和读取可选的服务输出。
package logstore

import (
	"errors"
	"fmt"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

type Limits struct {
	Days  int `json:"days"`
	MaxMB int `json:"maxMB"`
}

func DefaultLimits() Limits {
	return Limits{Days: 7, MaxMB: 100}
}

func (l Limits) Validate() error {
	if l.Days < 1 || l.Days > 3650 {
		return errors.New("日志保留天数应为 1 到 3650")
	}
	if l.MaxMB < 1 || l.MaxMB > 10240 {
		return errors.New("每个服务的日志容量应为 1 到 10240 MB")
	}
	return nil
}

const (
	queueBytes   = 8 << 20
	queueEntries = 1024
	batchBytes   = 250000
)

// Store 的工作协程独占文件系统操作和限制设置。锁只保护队列。
type Store struct {
	dir      string
	limits   Limits
	ready    *sync.Cond
	pending  []job
	size     int
	isClosed bool
	done     chan struct{}
}

type job struct {
	run    *run
	data   []byte
	action func()
}

type run struct {
	workspaceID, serviceID string
	warn                   func(error)
	once                   sync.Once
	hasStarted             bool // 仅写入协程访问，第一批包含启动分隔行。
	isSkipped              atomic.Bool
}

func (r *run) report(err error) {
	if r.warn != nil {
		// 警告可能需要服务状态锁，不能让磁盘队列或 PTY 等待界面通知。
		r.once.Do(func() { go r.warn(err) })
	}
}

// New 使用已创建的应用目录，调用方在启动时调用 SetLimits 清理历史，退出时调用 Close。
func New(dataDir string, limits Limits) *Store {
	if limits.Validate() != nil {
		limits = DefaultLimits()
	}
	s := &Store{
		dir:     dataDir,
		limits:  limits,
		ready:   sync.NewCond(&sync.Mutex{}),
		pending: []job{},
		done:    make(chan struct{}),
	}
	go s.process()
	return s
}

func (s *Store) process() {
	defer close(s.done)
	for {
		s.ready.L.Lock()
		for len(s.pending) == 0 && !s.isClosed {
			s.ready.Wait()
		}
		if len(s.pending) == 0 {
			s.ready.L.Unlock()
			return
		}
		j := s.pending[0]
		s.pending[0] = job{}
		s.pending = s.pending[1:]
		s.size -= len(j.data)
		s.ready.L.Unlock()

		if j.action != nil {
			j.action()
			continue
		}
		if j.run.isSkipped.Load() {
			continue
		}
		write := func(dir *os.Root) error {
			return s.limits.appendOutput(dir, j.data)
		}
		err := s.withService(
			j.run.workspaceID,
			j.run.serviceID,
			true,
			write,
		)
		if err != nil {
			if !j.run.hasStarted {
				// 即使目录稍后恢复，也不能让本轮输出接到上次运行末尾。
				j.run.isSkipped.Store(true)
			}
			j.run.report(fmt.Errorf("保存服务日志失败: %w", err))
			continue
		}
		j.run.hasStarted = true
	}
}

// Start 只接收当前运行的新输出，PTY 可以在回调返回后立即复用缓冲区。
func (s *Store) Start(workspaceID, serviceID string, warn func(error)) func([]byte) {
	r := &run{workspaceID: workspaceID, serviceID: serviceID, warn: warn}
	marker := []byte("\n── " + time.Now().Format(time.RFC3339Nano) + " 启动 ──\n")
	if !s.enqueue(r, marker) {
		r.report(errors.New("日志写入队列已满，本次运行未保存"))
		return func([]byte) {}
	}
	return func(data []byte) {
		for len(data) > 0 && !r.isSkipped.Load() {
			n := min(len(data), batchBytes)
			if !s.enqueue(r, data[:n]) {
				r.report(errors.New("日志写入队列已满，部分输出未保存"))
				return
			}
			data = data[n:]
		}
	}
}

func (s *Store) enqueue(r *run, data []byte) bool {
	s.ready.L.Lock()
	defer s.ready.L.Unlock()
	if s.isClosed {
		return true
	}
	if s.size+len(data) > queueBytes {
		return false
	}
	// 合并同一运行的连续小块，历史读取和删除指令仍保留其队列位置。
	n := len(s.pending)
	sameRun := n > 0 && s.pending[n-1].run == r
	if !sameRun || len(s.pending[n-1].data)+len(data) > batchBytes {
		if n >= queueEntries {
			return false
		}
		s.pending = append(s.pending, job{run: r})
	}
	j := &s.pending[len(s.pending)-1]
	j.data = append(j.data, data...)
	s.size += len(data)
	s.ready.Signal()
	return true
}

func (s *Store) do(action func() error) error {
	result := make(chan error, 1)
	s.ready.L.Lock()
	if s.isClosed {
		s.ready.L.Unlock()
		return os.ErrClosed
	}
	s.pending = append(s.pending, job{action: func() { result <- action() }})
	s.ready.Signal()
	s.ready.L.Unlock()
	return <-result
}

// SetLimits 即使历史文件清理失败也将新限制应用于后续写入。
func (s *Store) SetLimits(limits Limits) error {
	if err := limits.Validate(); err != nil {
		return err
	}
	return s.do(func() error {
		s.limits = limits
		return s.walk("", "", false)
	})
}

func (s *Store) Tail(workspaceID, serviceID string) (string, error) {
	var text string
	err := s.do(func() error {
		read := func(dir *os.Root) error {
			var err error
			text, err = s.limits.tail(dir)
			return err
		}
		return s.withService(
			workspaceID,
			serviceID,
			false,
			read,
		)
	})
	return text, err
}

// RemoveWorkspace 和 RemoveService 由已经停止对应输出的调用方发起。
func (s *Store) RemoveWorkspace(workspaceID string) error {
	if !validID(workspaceID) {
		return errors.New("工作区标识无效")
	}
	return s.do(func() error { return s.walk(workspaceID, "", true) })
}

func (s *Store) RemoveService(workspaceID, serviceID string) error {
	if !validID(workspaceID) || !validID(serviceID) {
		return errors.New("工作区或服务标识无效")
	}
	return s.do(func() error { return s.walk(workspaceID, serviceID, true) })
}

func (s *Store) Close() {
	s.ready.L.Lock()
	s.isClosed = true
	s.ready.Signal()
	s.ready.L.Unlock()
	<-s.done
}
