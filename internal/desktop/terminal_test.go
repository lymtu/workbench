package desktop

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"workbench/internal/store"
	"workbench/internal/workbench"
	"workbench/internal/workspace"
)

const testTarget = "terminal:dd66c584-298a-44ba-b955-ac39925f17fe"

type harness struct {
	*WorkspaceService
	dataDir      string
	writeWarning chan error
	accept       bool
	prompts      int
	requests     chan string
	quit         chan struct{}
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("ZDOTDIR", dir)
	t.Setenv("HISTFILE", "/dev/null")
	if err := os.WriteFile(filepath.Join(dir, ".zshrc"), []byte("PS1='ready> '\n"), 0600); err != nil {
		t.Fatal(err)
	}
	dataDir := t.TempDir()
	db, err := store.Open(t.Context(), dataDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	h := &harness{requests: make(chan string, 1), quit: make(chan struct{}, 1)}
	h.dataDir = dataDir
	h.writeWarning = make(chan error, 8)
	logs, err := workbench.OpenLogs(t.Context(), db, workbench.LogOptions{
		DataDir:      dataDir,
		WriteWarning: func(err error) { h.writeWarning <- err },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(logs.Close)
	guard := NewQuitGuard(
		func(id string) { h.requests <- id },
		func(string) { t.Error("quit timed out") },
		func() { h.quit <- struct{}{} },
	)
	h.WorkspaceService = New(
		workspace.New(db),
		nil,
		guard,
		func(context.Context, Prompt) bool { h.prompts++; return h.accept },
		Options{Logs: logs},
	)
	if err := h.Ready(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		ids := []string{}
		for _, task := range h.sessions.Running("") {
			ids = append(ids, task.ID())
		}
		if err := h.sessions.Quit(ctx, ids); err != nil {
			t.Error(err)
		}
	})
	return h
}

func (h *harness) add(t *testing.T) workspace.Entry {
	t.Helper()
	w, err := h.registry.Add(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.SaveConfig(t.Context(), w.ID, Config{Shell: "/bin/zsh"}); err != nil {
		t.Fatal(err)
	}
	return w
}

func (h *harness) open(t *testing.T, id string) Terminal {
	t.Helper()
	info, err := h.OpenTerminal(t.Context(), id, testTarget)
	if err != nil || info.RunID == "" || info.Title != "zsh" {
		t.Fatalf("open %+v, %v", info, err)
	}
	return info
}

func (h *harness) tryQuit(t *testing.T) bool {
	t.Helper()
	if h.guard.ShouldQuit() {
		t.Fatal("exit bypassed guard")
	}
	select {
	case id := <-h.requests:
		ok, err := h.FinishFlush(t.Context(), id, true)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	case <-time.After(time.Second):
		t.Fatal("missing save request")
		return false
	}
}

func TestManagedTerminals(t *testing.T) {
	ctx := t.Context()
	h := newHarness(t)
	first, second := h.add(t), h.add(t)
	file := filepath.Join(first.Path, "保留")
	if err := os.WriteFile(file, []byte("text"), 0600); err != nil {
		t.Fatal(err)
	}
	a, b := h.open(t, first.ID), h.open(t, second.ID)
	if a == b || h.open(t, first.ID) != a {
		t.Fatal("incorrect workspace identity")
	}
	if _, err := h.OpenTerminal(ctx, "missing", testTarget); err == nil {
		t.Fatal("unknown workspace")
	}
	if _, err := h.OpenTerminal(ctx, first.ID, "shell"); err == nil {
		t.Fatal("invalid target")
	}
	if h.tryQuit(t) || h.prompts != 1 {
		t.Fatal("did not cancel quit")
	}
	tasks, err := h.RemovalTasks(first.ID)
	if err != nil || !slices.Equal(tasks, []Terminal{a}) {
		t.Fatalf("tasks %+v, %v", tasks, err)
	}
	if err := h.Remove(ctx, first.ID, []string{b.RunID}); err == nil {
		t.Fatal("accepted stale confirmation")
	}
	if len(h.sessions.Running("")) != 2 {
		t.Fatal("cancellation stopped sessions")
	}
	if err := h.Remove(ctx, first.ID, []string{a.RunID}); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "text" {
		t.Fatal("project modified", err)
	}
	if _, err := h.Config(ctx, first.ID); err == nil {
		t.Fatal("reference retained")
	}
	if _, err := h.sessions.Lookup(a.RunID); err == nil {
		t.Fatal("old session accessible")
	}
	other, err := h.sessions.Lookup(b.RunID)
	if err != nil || len(h.sessions.Running("")) != 1 {
		t.Fatal("affected other task", err)
	}
	h.accept = true
	if !h.tryQuit(t) {
		t.Fatal("did not quit")
	}
	select {
	case <-other.Done():
	default:
		t.Fatal("quit before reclamation")
	}
	select {
	case <-h.quit:
	case <-time.After(time.Second):
		t.Fatal("missing app quit")
	}
	if _, err := h.OpenTerminal(ctx, second.ID, testTarget); err == nil {
		t.Fatal("start after quit")
	}
}

type memoryStream struct {
	ctx context.Context
	in  []string
	out [][]byte
}

func (m *memoryStream) Context() context.Context { return m.ctx }
func (m *memoryStream) Send(b []byte) error      { m.out = append(m.out, b); return nil }
func (m *memoryStream) ReceiveJSON(v any) error {
	if len(m.in) == 0 {
		return io.EOF
	}
	frame := m.in[0]
	m.in = m.in[1:]
	return json.Unmarshal([]byte(frame), v)
}

func TestTerminalStreamAndClose(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	h := newHarness(t)
	w := h.add(t)
	a := h.open(t, w.ID)
	if err := h.ResizeTerminal(
		a.RunID,
		32,
		103,
		true,
	); err != nil {
		t.Fatal(err)
	}
	send := func(id, text string) bool {
		t.Helper()
		data, err := json.Marshal(map[string]string{"runId": id, "text": text})
		if err != nil {
			t.Fatal(err)
		}
		input := &memoryStream{ctx: ctx, in: []string{string(data)}}
		h.input(input)
		return len(input.out) == 1 && bytes.Equal(input.out[0], []byte{1})
	}
	var offset uint64
	var screen bytes.Buffer
	pull := func(id string) bool {
		t.Helper()
		msg := "{\"runId\":\"" + id + "\",\"offset\":\"" + strconv.FormatUint(offset, 10) + "\"}"
		// 单次拉取后断开，重连时从已消费处继续。
		output := &memoryStream{ctx: ctx, in: []string{msg, msg}}
		h.output(output)
		if len(output.out) != 1 {
			t.Fatalf("unexpected frames %d, %v after %q", len(output.out), ctx.Err(), screen.String())
		}
		frame := output.out[0]
		if len(frame) < 8 || binary.BigEndian.Uint64(frame) != offset {
			t.Fatal("wrong output offset")
		}
		screen.Write(frame[8:])
		offset += uint64(len(frame) - 8)
		return len(frame) > 8
	}
	for !bytes.Contains(screen.Bytes(), []byte("ready>")) && pull(a.RunID) {
	}
	if !send(a.RunID, "pwd; /bin/sh -c 'stty size; exec /bin/sleep 30'\r") {
		t.Fatal("input not acknowledged")
	}
	for !bytes.Contains(screen.Bytes(), []byte("32 103")) && pull(a.RunID) {
	}
	if !bytes.Contains(screen.Bytes(), []byte(w.Path)) {
		t.Fatalf("wrong working directory %q", screen.String())
	}
	session, err := h.sessions.Lookup(a.RunID)
	if err != nil {
		t.Fatal(err)
	}
	for !session.Busy() {
		if ctx.Err() != nil {
			t.Fatal("terminal did not become busy")
		}
		time.Sleep(5 * time.Millisecond)
	}
	closeTab := func(runID string) bool {
		t.Helper()
		ok, err := h.CloseTerminal(
			ctx,
			w.ID,
			testTarget,
			runID,
		)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if closeTab(a.RunID) || h.prompts != 1 {
		t.Fatal("busy terminal closed without consent")
	}
	h.accept = true
	if !closeTab(a.RunID) || h.prompts != 2 {
		t.Fatal("busy terminal not closed")
	}
	b := h.open(t, w.ID)
	if b == a || send(a.RunID, "exit\r") {
		t.Fatal("stale input reached new session")
	}
	if !send(b.RunID, "echo 中文; exit\r") {
		t.Fatal("new session inaccessible")
	}
	offset = 0
	screen.Reset()
	for pull(b.RunID) {
	}
	if !bytes.Contains(screen.Bytes(), []byte("中文")) {
		t.Fatalf("missing tail %q", screen.String())
	}
	if !closeTab(b.RunID) || h.prompts != 2 {
		t.Fatal("exited terminal prompted")
	}
}

func TestQuitRechecksTasks(t *testing.T) {
	h := newHarness(t)
	first, second := h.add(t), h.add(t)
	h.open(t, first.ID)
	h.confirm = func(context.Context, Prompt) bool {
		if h.guard.ShouldQuit() {
			t.Fatal("duplicate quit accepted")
		}
		h.open(t, second.ID)
		return true
	}
	if h.guard.ShouldQuit() {
		t.Fatal("quit did not wait for save")
	}
	id := <-h.requests
	if ok, err := h.FinishFlush(t.Context(), id, true); ok || err == nil {
		t.Fatalf("stale confirmation accepted: %v, %v", ok, err)
	}
	if len(h.sessions.Running("")) != 2 {
		t.Fatal("stale confirmation affected processes")
	}
	h.confirm = func(context.Context, Prompt) bool { return true }
	if !h.tryQuit(t) {
		t.Fatal("quit retry failed")
	}
}

func TestOpenTerminalUnavailableDirectory(t *testing.T) {
	h := newHarness(t)
	w := h.add(t)
	moved := filepath.Join(t.TempDir(), "新位置")
	if err := os.Rename(w.Path, moved); err != nil {
		t.Fatal(err)
	}
	if _, err := h.OpenTerminal(t.Context(), w.ID, testTarget); err == nil {
		t.Fatal("started in unavailable directory")
	}
	if len(h.sessions.Running("")) != 0 {
		t.Fatal("failed start retained a task")
	}
	if _, err := h.registry.Relocate(t.Context(), w.ID, moved); err != nil {
		t.Fatal(err)
	}
	h.open(t, w.ID)
}
