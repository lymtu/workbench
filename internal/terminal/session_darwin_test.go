package terminal

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func startTest(t *testing.T, args ...string) *Session {
	t.Helper()
	dir := t.TempDir()
	s, err := Start(Options{Dir: dir, Shell: "/bin/zsh", Args: args, Env: []string{"HOME=" + dir, "HISTFILE=/dev/null", "PS1=ready> ", "TEST_VAR=中文"}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		if err := s.Stop(ctx); err != nil {
			t.Error(err)
			s.process.Kill()
		}
	})
	return s
}

func waitOutput(t *testing.T, s *Session, substr string) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	var buf strings.Builder
	for !strings.Contains(buf.String(), substr) {
		start, b, err := s.Read(ctx, uint64(buf.Len()))
		if err != nil || start != uint64(buf.Len()) {
			t.Fatalf("reading %q: %v, output %q", substr, err, buf.String())
		}
		buf.Write(b)
	}
	return buf.String()
}

func TestInteractive(t *testing.T) {
	s := startTest(t, "-f", "-i")
	waitOutput(t, s, "ready>")
	if s.Busy() {
		jobs, err := s.jobs()
		t.Fatalf("idle shell busy: %v %v", jobs, err)
	}
	if s.ExitCode() != -1 || s.Title() != "zsh" {
		t.Fatal("invalid running state")
	}
	if err := s.Resize(105, 39); err != nil {
		t.Fatal(err)
	}
	if err := s.Write(t.Context(), []byte("stty size; echo $TEST_VAR; exit 23\r")); err != nil {
		t.Fatal(err)
	}
	waitOutput(t, s, "中文")
	select {
	case <-s.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("did not exit")
	}
	_, data, err := s.Read(t.Context(), 0)
	if err != nil || !bytes.Contains(data, []byte("39 105")) || s.ExitCode() != 23 {
		t.Fatalf("exit %d, data %q err %v", s.ExitCode(), data, err)
	}
	if _, _, err := s.Read(t.Context(), uint64(len(data))); err != io.EOF {
		t.Fatal(err)
	}
}

func TestStopJobs(t *testing.T) {
	s := startTest(t, "-f", "-i")
	waitOutput(t, s, "ready>")
	if err := s.Write(t.Context(), []byte("sleep 50 & sleep 60\r")); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		jobs, err := s.jobs()
		if err != nil {
			t.Fatal(err)
		}
		if len(jobs) == 2 {
			if !s.Busy() {
				t.Fatal("not busy")
			}
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			if err := s.Stop(ctx); err != nil {
				t.Fatal(err)
			}
			for _, pid := range jobs {
				if err := unix.Kill(pid, 0); err != unix.ESRCH {
					t.Errorf("job %d still alive: %v", pid, err)
				}
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("missing jobs %v", jobs)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
func TestInvalid(t *testing.T) {
	if _, err := Start(Options{Dir: "."}); err == nil {
		t.Error("relative dir accepted")
	}
	if _, err := Start(Options{Dir: t.TempDir(), Shell: "/nonexistent"}); !errors.Is(err, os.ErrNotExist) {
		t.Error(err)
	}
}

func TestReplayAfterExit(t *testing.T) {
	s := startTest(t, "-f", "-c", "/usr/bin/head -c 2097152 /dev/zero; printf tail")
	select {
	case <-s.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("output blocked without reader")
	}
	var pos uint64
	for i := range historySize / packetSize {
		start, data, err := s.Read(t.Context(), pos)
		want := uint64(historySize + 4 + i*packetSize)
		if err != nil || start != want || len(data) != packetSize {
			t.Fatalf("read %d: start %d, len %d, err %v", i, start, len(data), err)
		}
		if i == historySize/packetSize-1 && !bytes.HasSuffix(data, []byte("tail")) {
			t.Fatal("missing tail")
		}
		pos = start + uint64(len(data))
	}
	if _, _, err := s.Read(t.Context(), pos); err != io.EOF {
		t.Fatal(err)
	}
	if _, _, err := s.Read(t.Context(), pos+1); err == nil {
		t.Fatal("future offset accepted")
	}
}

func TestConcurrentStopAndCancel(t *testing.T) {
	s := startTest(t, "-f", "-c", "stty raw -echo; trap '' HUP TERM; printf ready; while true; do :; done")
	waitOutput(t, s, "ready")
	if err := s.Resize(0, 24); err == nil {
		t.Fatal("zero width accepted")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 40*time.Millisecond)
	defer cancel()
	if _, _, err := s.Read(ctx, 5); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("read: %v", err)
	}
	if err := s.Stop(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("stop: %v", err)
	}
	writeCtx, stopWrite := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer stopWrite()
	if err := s.Write(writeCtx, bytes.Repeat([]byte("x"), 1<<20)); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("write: %v", err)
	}
	stopCtx, cancelStops := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancelStops()
	results := make(chan error, 8)
	for range cap(results) {
		go func() { results <- s.Stop(stopCtx) }()
	}
	for range cap(results) {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if s.ExitCode() != -1 || s.Busy() {
		t.Error("invalid state after forced shutdown")
	}
	if err := s.Write(t.Context(), []byte("ls")); err == nil {
		t.Error("accepted input after shutdown")
	}
}

func TestBackgroundJob(t *testing.T) {
	s := startTest(t, "-f", "-i")
	other := startTest(t, "-f", "-i")
	waitOutput(t, s, "ready>")
	waitOutput(t, other, "ready>")
	if s.ID() == other.ID() {
		t.Fatal("reused run ID")
	}
	if err := s.Write(t.Context(), []byte("sleep 50 & echo $TEST_VAR\r")); err != nil {
		t.Fatal(err)
	}
	waitOutput(t, s, "中文")
	if !s.Busy() {
		t.Error("background job missed")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if err := s.Stop(ctx); err != nil {
		t.Fatal(err)
	}
	if err := other.Write(t.Context(), []byte("echo $TEST_VAR\r")); err != nil {
		t.Fatal(err)
	}
	waitOutput(t, other, "中文")
}
