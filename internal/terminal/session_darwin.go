// Package terminal owns interactive shell processes and their in-memory PTY output.
package terminal

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

type Options struct {
	Dir       string
	Shell     string
	Args      []string
	Env       []string
	Previous  *Session
	IsService bool
	// StartLog 仅在服务进程启动成功后调用。返回的回调须在返回前复制数据，不等待磁盘。
	StartLog func() func([]byte)
}

type Session struct {
	id        string
	title     string
	process   *os.Process
	isService bool
	master    *os.File
	fdMu      sync.RWMutex
	input     chan struct{}
	output    output
	runStart  uint64
	done      chan struct{}
	stop      chan chan error
	started   unix.Timeval
	code      int
	stopErr   error
}

func Start(opts Options) (*Session, error) {
	if opts.Shell == "" {
		opts.Shell = os.Getenv("SHELL")
	}
	if opts.Shell == "" {
		opts.Shell = "/bin/zsh"
	}
	if !filepath.IsAbs(opts.Dir) || !filepath.IsAbs(opts.Shell) {
		return nil, errors.New("terminal directory and shell must be absolute paths")
	}
	if opts.Args == nil {
		opts.Args = []string{"-i"}
	}
	cmd := exec.Command(opts.Shell, opts.Args...)
	cmd.Dir = opts.Dir
	cmd.Env = append(append(cmd.Environ(), "TERM=xterm-256color"), opts.Env...)
	master, err := startPTY(cmd)
	if err != nil {
		return nil, fmt.Errorf("start terminal %q in %q: %w", opts.Shell, opts.Dir, err)
	}
	s := &Session{
		id:        rand.Text(),
		title:     filepath.Base(opts.Shell),
		process:   cmd.Process,
		isService: opts.IsService,
		master:    master,
		input:     make(chan struct{}, 1),
		done:      make(chan struct{}),
		stop:      make(chan chan error),
	}
	// Read before Wait can reap the root and make its PID reusable.
	if p, err := unix.SysctlKinfoProc("kern.proc.pid", s.process.Pid); err == nil {
		s.started = p.Proc.P_starttime
	}
	if prev := opts.Previous; prev != nil {
		prev.output.mu.Lock()
		s.output.end = prev.output.end
		s.output.ring = prev.output.ring
		prev.output.mu.Unlock()
		s.output.append(separator("重新启动"))
		s.runStart = s.output.end
	}
	var record func([]byte)
	if opts.IsService && opts.StartLog != nil {
		record = opts.StartLog()
	}
	go s.run(cmd, record)
	return s, nil
}

func separator(action string) []byte {
	return []byte("── " + time.Now().Format(time.DateTime) + " " + action + " ──\r\n")
}

// 停止时恢复普通屏，后续重启行可直接接在停止行之后。
func (s *Session) stopSeparator() []byte {
	// CAN 截断未结束的转义序列。1047l 返回普通屏，不恢复可能过期的光标。
	// DECSTR 重置滚动区域，但不清理 xterm 的鼠标协议和编码。
	const reset = "\x18\x1b[?1047l\x1b[?9;1000;1002;1003;1004;1006;1016;2004;2026l\x1b[!p\x1b[0m"
	o := &s.output
	position := ""
	for i := o.end - min(o.end-s.runStart, historySize); i < o.end; i++ {
		// ESC 或 UTF-8 编码的 C1 控制符可能改变光标行。移至视窗底部再换行，
		// 以免未退出的备用屏或上移的光标导致普通屏的旧行被覆盖。
		b := o.ring[i%historySize]
		c1 := b == 0xc2 && i+1 < o.end
		if c1 {
			next := o.ring[(i+1)%historySize]
			c1 = next >= 0x80 && next <= 0x9f
		}
		if b == 0x1b || c1 {
			position = "\x1b[65535;1H"
			break
		}
	}
	return append([]byte(reset+position+"\r\n"), separator("停止")...)
}

// Configure nonblocking I/O before spawning so setup failures cannot orphan a child.
func startPTY(cmd *exec.Cmd) (*os.File, error) {
	master, tty, err := pty.Open()
	if err != nil {
		return nil, err
	}
	defer tty.Close()
	if err := unix.SetNonblock(int(master.Fd()), true); err != nil {
		master.Close()
		return nil, err
	}
	if err := pty.Setsize(master, &pty.Winsize{Cols: 80, Rows: 24}); err != nil {
		master.Close()
		return nil, err
	}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = tty, tty, tty
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err := cmd.Start(); err != nil {
		master.Close()
		return nil, err
	}
	return master, nil
}

func (s *Session) ID() string            { return s.id }
func (s *Session) Title() string         { return s.title }
func (s *Session) Done() <-chan struct{} { return s.done }

// RunStart 是本轮 PTY 输出的首字节偏移，此前保留的历史只供回放。
func (s *Session) RunStart() uint64 { return s.runStart }

func (s *Session) ExitCode() int {
	select {
	case <-s.done:
		return s.code
	default:
		return -1
	}
}

// Stop cancels only the caller's wait if ctx expires after shutdown begins.
func (s *Session) Stop(ctx context.Context) error {
	select {
	case <-s.done:
		return s.stopErr
	default:
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	reply := make(chan error, 1)
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.done:
		return s.stopErr
	case s.stop <- reply:
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.done:
		return s.stopErr
	case err := <-reply:
		return err
	}
}

func (s *Session) run(cmd *exec.Cmd, record func([]byte)) {
	drained := make(chan error, 1)
	finished := make(chan struct{})
	go func() { drained <- s.drain(finished, record) }()
	exited := make(chan struct{})
	go func() {
		err := cmd.Wait()
		if err != nil && cmd.ProcessState == nil {
			s.stopErr = fmt.Errorf("wait for terminal: %w", err)
		}
		s.code = -1
		if cmd.ProcessState != nil {
			s.code = cmd.ProcessState.ExitCode()
		}
		close(exited)
	}()
	s.supervise(exited)
	close(finished)
	readErr := <-drained
	s.fdMu.Lock()
	s.master.Close()
	s.fdMu.Unlock()
	if s.isService {
		s.output.append(s.stopSeparator())
	}
	close(s.done)
	s.output.finish(readErr)
}

func (s *Session) drain(finished <-chan struct{}, record func([]byte)) error {
	fd := int(s.master.Fd())
	fds := []unix.PollFd{{Fd: int32(fd), Events: unix.POLLIN}}
	var buf [packetSize]byte
	for {
		n, err := unix.Read(fd, buf[:])
		if n > 0 {
			s.output.append(buf[:n])
			if record != nil {
				record(buf[:n])
			}
			continue
		}
		switch err {
		case nil, unix.EIO:
			return nil
		case unix.EINTR:
			continue
		case unix.EAGAIN:
			select {
			case <-finished:
				return nil
			default:
			}
			if _, err := unix.Poll(fds, 100); err != nil && err != unix.EINTR {
				return fmt.Errorf("poll terminal: %w", err)
			}
		default:
			return fmt.Errorf("read terminal: %w", err)
		}
	}
}

func (s *Session) Resize(cols, rows int) error {
	validCols := cols > 0 && cols <= 65535
	validRows := rows > 0 && rows <= 65535
	if !validCols || !validRows {
		return fmt.Errorf("invalid terminal size %dx%d", cols, rows)
	}
	s.fdMu.RLock()
	defer s.fdMu.RUnlock()
	if err := pty.Setsize(s.master, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}); err != nil {
		return fmt.Errorf("resize terminal: %w", err)
	}
	return nil
}

func (s *Session) Write(ctx context.Context, data []byte) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-s.done:
		return os.ErrClosed
	case s.input <- struct{}{}:
	}
	defer func() { <-s.input }()
	for len(data) > 0 {
		if err := ctx.Err(); err != nil {
			return err
		}
		s.fdMu.RLock()
		n, err := unix.Write(int(s.master.Fd()), data)
		s.fdMu.RUnlock()
		switch err {
		case nil:
			data = data[n:]
		case unix.EINTR:
			continue
		case unix.EAGAIN:
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-s.done:
				return os.ErrClosed
			case <-time.After(5 * time.Millisecond):
			}
		default:
			return fmt.Errorf("write terminal: %w", err)
		}
	}
	return nil
}
