package logstore

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestStartAndTail(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, DefaultLimits())
	defer s.Close()
	check(t, s.SetLimits(DefaultLimits()))
	text, err := s.Tail("work", "one")
	check(t, err)
	if text != "" {
		t.Fatal(text)
	}
	path := filepath.Join(dir, "logs")
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("unexpected log directory: %v", err)
	}
	data := []byte("中文\r\n\x1b[31mred\xff")
	s.Start("work", "one", nil)(data)
	clear(data)
	s.Close()
	s = New(dir, DefaultLimits())
	defer s.Close()
	s.Start("work", "one", nil)([]byte("second"))
	text, err = s.Tail("work", "one")
	check(t, err)
	hasFirst := strings.Contains(text, "中文\n[31mred�")
	hasBoth := hasFirst && strings.HasSuffix(text, "second")
	if strings.Count(text, "启动") != 2 || !hasBoth {
		t.Fatalf("unexpected history %q", text)
	}
	if !utf8.ValidString(text) {
		t.Fatal("history is invalid utf-8")
	}
	check(t, filepath.Walk(path, func(_ string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.Mode().Perm()&0077 != 0 {
			t.Errorf("permissions: %v", info.Mode())
		}
		return nil
	}))
}

func TestSetLimits(t *testing.T) {
	if DefaultLimits() != (Limits{Days: 7, MaxMB: 100}) {
		t.Fatal(DefaultLimits())
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "logs", "work", "one")
	check(t, os.MkdirAll(path, 0700))
	first := filepath.Join(path, "1700000000000000001.log")
	second := filepath.Join(path, "1700000000000000002.log")
	third := filepath.Join(path, "1700000000000000003.log")
	for _, file := range []string{first, second, third} {
		check(t, os.WriteFile(file, bytes.Repeat([]byte("x"), 600000), 0600))
	}
	expired := time.Now().Add(-8 * 24 * time.Hour)
	check(t, os.Chtimes(third, expired, expired))
	s := New(dir, DefaultLimits())
	defer s.Close()
	check(t, s.SetLimits(DefaultLimits()))
	if _, err := os.Stat(third); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("expired segment remains")
	}
	for _, limits := range []Limits{
		{Days: 0, MaxMB: 1}, {Days: 1, MaxMB: 0},
		{Days: 3651, MaxMB: 1}, {Days: 1, MaxMB: 10241},
	} {
		if err := s.SetLimits(limits); err == nil {
			t.Fatal(limits)
		}
	}
	_, err := os.Stat(first)
	check(t, err)
	check(t, s.SetLimits(Limits{Days: 1, MaxMB: 1}))
	if _, err := os.Stat(first); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("oldest segment remains")
	}
	_, err = os.Stat(second)
	check(t, err)
	write := s.Start("work", "one", nil)
	write(bytes.Repeat([]byte("z"), 2100000))
	write([]byte("end"))
	text, err := s.Tail("work", "one")
	check(t, err)
	if len(text) != tailBytes || !strings.HasSuffix(text, "zzzend") {
		t.Fatalf("unexpected tail size %d", len(text))
	}
	entries, err := os.ReadDir(path)
	check(t, err)
	var total int64
	for _, e := range entries {
		info, err := e.Info()
		check(t, err)
		total += info.Size()
	}
	if total > megabyte || len(entries) < 2 {
		t.Fatalf("unexpected rotation %d", total)
	}
}

func TestRemove(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, DefaultLimits())
	defer s.Close()
	s.Start("a", "one", nil)([]byte("discard"))
	s.Start("a", "two", nil)([]byte("sibling"))
	s.Start("b", "one", nil)([]byte("keep"))
	check(t, s.RemoveService("a", "one"))
	text, err := s.Tail("a", "one")
	check(t, err)
	if text != "" {
		t.Fatal(text)
	}
	text, err = s.Tail("a", "two")
	check(t, err)
	if !strings.HasSuffix(text, "sibling") {
		t.Fatal(text)
	}
	check(t, s.RemoveWorkspace("a"))
	check(t, s.RemoveWorkspace("a"))
	if _, err := os.Stat(filepath.Join(dir, "logs", "a")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	text, err = s.Tail("b", "one")
	check(t, err)
	if !strings.HasSuffix(text, "keep") {
		t.Fatal(text)
	}
	for _, id := range []string{"", ".", "..", "a/../b", "/tmp", "a\\b"} {
		if s.RemoveWorkspace(id) == nil || s.RemoveService("b", id) == nil {
			t.Fatalf("accepted %q", id)
		}
	}
}

func TestRejectLinks(t *testing.T) {
	for _, level := range []string{"logs", "work", "one", "1700000000000000000.log", "hardlink"} {
		t.Run(level, func(t *testing.T) {
			dir := t.TempDir()
			target := t.TempDir()
			external := filepath.Join(target, "1700000000000000000.log")
			check(t, os.WriteFile(external, []byte("safe"), 0600))
			path := dir
			for _, part := range []string{"logs", "work", "one", "1700000000000000000.log"} {
				path = filepath.Join(path, part)
				if part == level {
					if strings.HasSuffix(level, ".log") {
						target = external
					}
					check(t, os.Symlink(target, path))
					break
				}
				if strings.HasSuffix(part, ".log") {
					check(t, os.Link(external, path))
					break
				}
				check(t, os.Mkdir(path, 0700))
			}
			s := New(dir, DefaultLimits())
			defer s.Close()
			warning := make(chan error, 2)
			write := s.Start("work", "one", func(err error) { warning <- err })
			write([]byte("unsafe"))
			if _, err := s.Tail("work", "one"); err == nil {
				t.Fatal("read through link")
			}
			write([]byte("again"))
			if err := s.RemoveWorkspace("work"); err == nil {
				t.Fatal("deleted through link")
			}
			s.Close()
			select {
			case <-warning:
			case <-time.After(time.Second):
				t.Fatal("missing warning")
			}
			if len(warning) > 0 {
				t.Fatal("duplicate warning")
			}
			data, err := os.ReadFile(external)
			check(t, err)
			if string(data) != "safe" {
				t.Fatal("external log modified")
			}
		})
	}
}

func TestQueueOverflow(t *testing.T) {
	s := New(t.TempDir(), DefaultLimits())
	defer s.Close()
	release := make(chan struct{})
	defer close(release)
	blocked := make(chan struct{})
	go s.do(func() error { close(blocked); <-release; return nil })
	<-blocked
	warning := make(chan error, 1)
	write := s.Start("w", "s", func(err error) { warning <- err })
	go write(make([]byte, queueBytes+1))
	select {
	case <-warning:
	case <-time.After(3 * time.Second):
		t.Fatal("write blocked")
	}
}

func TestCloseConcurrent(t *testing.T) {
	s := New(t.TempDir(), DefaultLimits())
	write := s.Start("w", "s", nil)
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() { write([]byte("more")) })
		wg.Go(func() { s.Tail("w", "s") })
		wg.Go(s.Close)
	}
	wg.Wait()
	_, err := s.Tail("w", "s")
	if !errors.Is(err, os.ErrClosed) {
		t.Fatal(err)
	}
}

func TestDefaultCapacity(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "logs", "work", "one")
	check(t, os.MkdirAll(path, 0700))
	first := filepath.Join(path, "1700000000000000001.log")
	second := filepath.Join(path, "1700000000000000002.log")
	for _, name := range []string{first, second} {
		check(t, os.WriteFile(name, []byte{}, 0600))
		check(t, os.Truncate(name, 50*megabyte))
	}
	s := New(dir, DefaultLimits())
	defer s.Close()
	check(t, s.SetLimits(DefaultLimits()))
	_, err := os.Stat(first)
	check(t, err)
	s.Start("work", "one", nil)([]byte("overflow"))
	s.Close()
	if _, err := os.Stat(first); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("oldest segment remains")
	}
	_, err = os.Stat(second)
	check(t, err)
}

func TestStartAfterMarkerFailure(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, DefaultLimits())
	defer s.Close()
	s.Start("work", "svc", nil)([]byte("first"))
	original, err := s.Tail("work", "svc")
	check(t, err)
	if !strings.HasSuffix(original, "first") {
		t.Fatal(original)
	}

	path := filepath.Join(dir, "logs")
	check(t, os.Chmod(path, 0755))
	warnings := make(chan error, 2)
	write := s.Start("work", "svc", func(err error) { warnings <- err })
	select {
	case <-warnings:
	case <-time.After(time.Second):
		t.Fatal("missing warning")
	}
	write([]byte("failed"))
	if _, err := s.Tail("work", "svc"); err == nil {
		t.Fatal("unsafe permissions")
	}
	check(t, os.Chmod(path, 0700))
	write([]byte("after recovery"))
	got, err := s.Tail("work", "svc")
	check(t, err)
	if got != original {
		t.Fatalf("unmarked output appended: %q", got)
	}
	s.Start("work", "svc", nil)([]byte("third"))
	got, err = s.Tail("work", "svc")
	check(t, err)
	hasBoth := strings.HasPrefix(got, original) && strings.HasSuffix(got, "third")
	if !hasBoth || strings.Count(got, "启动") != 2 {
		t.Fatal(got)
	}
	if len(warnings) != 0 {
		t.Fatal("duplicate warning")
	}
}
