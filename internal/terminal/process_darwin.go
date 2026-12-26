package terminal

import (
	"errors"
	"fmt"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

func (s *Session) Busy() bool {
	select {
	case <-s.done:
		return false
	default:
	}
	s.fdMu.RLock()
	fg, err := unix.IoctlGetInt(int(s.master.Fd()), unix.TIOCGPGRP)
	s.fdMu.RUnlock()
	if err != nil || fg != s.process.Pid {
		return true
	}
	root, err := unix.SysctlKinfoProc("kern.proc.pid", s.process.Pid)
	if err != nil || unix.ByteSliceToString(root.Proc.P_comm[:]) != s.title {
		return true
	}
	jobs, err := s.jobs()
	return err != nil || len(jobs) > 0
}

// PTY sessions have their own SID. A background job can have a different
// process group from both the shell and the terminal's foreground group.
func (s *Session) jobs() (map[int]int, error) {
	procs, err := unix.SysctlKinfoProcSlice("kern.proc.all")
	if err != nil {
		return nil, fmt.Errorf("inspect terminal processes: %w", err)
	}
	jobs := make(map[int]int)
	for i := range procs {
		p := &procs[i]
		pid := int(p.Proc.P_pid)
		if pid == s.process.Pid && p.Proc.P_starttime != s.started {
			if s.started == (unix.Timeval{}) {
				return nil, errors.New("cannot verify terminal session leader")
			}
			// A new session has already reused the old leader's PID.
			return make(map[int]int), nil
		}
		if pid <= 1 || pid == s.process.Pid {
			continue
		}
		sid, err := unix.Getsid(pid)
		if err == unix.ESRCH {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("inspect session of process %d: %w", pid, err)
		}
		group := int(p.Eproc.Pgid)
		if sid == s.process.Pid && group > 1 {
			jobs[group] = pid
		}
	}
	return jobs, nil
}

func (s *Session) signalJobs(jobs map[int]int, sig unix.Signal) error {
	for group, pid := range jobs {
		sid, err := unix.Getsid(pid)
		if err != nil || sid != s.process.Pid {
			continue
		}
		pgid, err := unix.Getpgid(pid)
		if err != nil || pgid != group {
			continue
		}
		if err := unix.Kill(-group, sig); err != nil && err != unix.ESRCH {
			return fmt.Errorf("signal terminal group %d: %w", group, err)
		}
	}
	return nil
}

func (s *Session) stopJobs() error {
	deadline := time.Now().Add(500 * time.Millisecond)
	signaled := make(map[int]bool)
	for {
		jobs, err := s.jobs()
		if err != nil {
			return err
		}
		if len(jobs) == 0 {
			return nil
		}
		sig := unix.SIGTERM
		if time.Now().After(deadline) {
			sig = unix.SIGKILL
		} else {
			// Give each group time to run its TERM handler without interruption.
			for group := range jobs {
				if signaled[group] {
					delete(jobs, group)
				}
				signaled[group] = true
			}
		}
		if err := s.signalJobs(jobs, sig); err != nil {
			return err
		}
		if time.Now().After(deadline.Add(time.Second)) {
			return errors.New("terminal jobs still running")
		}
		time.Sleep(25 * time.Millisecond)
	}
}

// A failed check leaves the session supervised. A later Stop retries it.
func (s *Session) supervise(exited <-chan struct{}) {
	var reply chan error
	for {
		select {
		case <-exited:
		case reply = <-s.stop:
			if err := s.hangup(exited); err != nil {
				reply <- err
				reply = nil
				continue
			}
		}
		for {
			err := s.stopJobs()
			if err == nil {
				return
			}
			if reply != nil {
				reply <- err
			}
			reply = <-s.stop
		}
	}
}

func (s *Session) hangup(exited <-chan struct{}) error {
	if err := s.stopJobs(); err != nil {
		return err
	}
	signal := unix.SIGHUP
	if s.isService {
		signal = unix.SIGTERM
	}
	if err := s.process.Signal(signal); err != nil && !errors.Is(err, os.ErrProcessDone) {
		return fmt.Errorf("hang up shell: %w", err)
	}
	select {
	case <-exited:
		return nil
	case <-time.After(500 * time.Millisecond):
	}
	if err := s.process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
		return fmt.Errorf("kill shell: %w", err)
	}
	<-exited
	return nil
}
