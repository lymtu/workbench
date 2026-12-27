package terminal

import (
	"bytes"
	"context"
	"io"
	"os"
	"os/exec"
	"regexp"
	"testing"
	"time"
)

// 字节保留并不保证在 xterm 中仍然可见，用前端实际安装的解析器检查重启边界。
func TestRestartHistory(t *testing.T) {
	const frontend = "../../frontend"
	if _, err := os.Stat(frontend + "/node_modules/@xterm/xterm"); os.IsNotExist(err) {
		t.Skip("run npm --prefix frontend ci to test xterm replay")
	}
	for _, tc := range []struct{ name, suffix string }{
		{name: "normal"},
		{name: "input modes", suffix: "\x1b[6n\x1b[?1;66;1000;1004;1006;2004h\x1b[4h"},
		{name: "incomplete csi", suffix: "\x1b[?1003h\x1b[31;"},
		{name: "incomplete osc", suffix: "\x1b[?1002h\x1b]0;unfinished"},
		{name: "incomplete dcs", suffix: "\x1b[?9h\x1bP$q"},
		{name: "cursor up", suffix: "\x1b[H"},
		{name: "scroll margins", suffix: "\x1b[1;2r\x1b[?6h"},
		{name: "alternate 47", suffix: "\x1b[?47h\x1b[Htemporary"},
		{name: "alternate 1047", suffix: "\x1b[?1047h\x1b[Htemporary"},
		{name: "alternate 1049", suffix: "\x1b[?1049h\x1b[Htemporary"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			previous, err := Start(Options{
				Dir: t.TempDir(), Shell: "/bin/sh", IsService: true,
				Args: []string{"-c", `printf 'ready\nfirst\ngot:first\n%s' "$1"`, "sh", tc.suffix},
			})
			if err != nil {
				t.Fatal(err)
			}
			defer previous.Stop(ctx)
			select {
			case <-previous.Done():
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			s, err := Start(Options{
				Dir: t.TempDir(), Shell: "/bin/sh", Args: []string{"-c", "echo second"},
				IsService: true, Previous: previous,
			})
			if err != nil {
				t.Fatal(err)
			}
			defer s.Stop(ctx)
			select {
			case <-s.Done():
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			_, data, err := s.Read(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			boundary := s.RunStart()
			if boundary > uint64(len(data)) || !bytes.HasPrefix(data[boundary:], []byte("second\r\n")) {
				t.Fatalf("run boundary %d in %q", boundary, data)
			}
			cmd := exec.CommandContext(
				ctx,
				"node",
				"-e",
				`
const { Terminal } = require("@xterm/xterm");
const assert = require("node:assert/strict");
const term = new Terminal();
const defaults = term.modes;
const data = require("node:fs").readFileSync(0);
const boundary = data.indexOf("second");
term.write(data.subarray(0, boundary), () => {
  assert.deepEqual(term.modes, defaults);
  assert.equal(term.buffer.active.type, "normal");
});
term.write(data.subarray(boundary), () => {
  assert.deepEqual(term.modes, defaults);
  const buffer = term.buffer.active;
  assert.equal(buffer.type, "normal");
  const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
  assert.deepEqual(lines.slice(0,3), ["ready", "first", "got:first"]);
  assert.equal(lines.length, 7);
  assert.match(lines[3], /^── .+ 停止 ──$/);
  assert.match(lines[4], /^── .+ 重新启动 ──$/);
  assert.equal(lines[5], "second");
  assert.match(lines[6], /^── .+ 停止 ──$/);
  console.log("ok");
});
`,
			)
			cmd.Dir = frontend
			cmd.Stdin = bytes.NewReader(data)
			if out, err := cmd.CombinedOutput(); err != nil || string(out) != "ok\n" {
				t.Fatalf("xterm: %s %v", out, err)
			}
		})
	}
}

func TestServiceStopOutput(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var log bytes.Buffer
	s, err := Start(Options{
		Dir: t.TempDir(), Shell: "/bin/sh", IsService: true,
		Args: []string{"-c", `trap 'printf tail; exit 0' TERM; printf ready; read value`},
		StartLog: func() func([]byte) {
			return func(data []byte) { log.Write(data) }
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Stop(ctx)
	ready := waitOutput(t, s, "ready")
	if ready != "ready" {
		t.Fatalf("unexpected running output %q", ready)
	}
	for range 2 {
		if err := s.Stop(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if log.String() != "readytail" {
		t.Fatalf("unexpected log %q", log.String())
	}
	_, data, err := s.Read(ctx, uint64(len(ready)))
	if err != nil {
		t.Fatal(err)
	}
	stop := regexp.MustCompile(`\r\n── \d{4}-\d\d-\d\d \d\d:\d\d:\d\d 停止 ──\r\n$`)
	hasOneStop := stop.Match(data) && bytes.Count(data, []byte("停止")) == 1
	if !bytes.HasPrefix(data, []byte("tail")) || !hasOneStop {
		t.Fatalf("unexpected stop output %q", data)
	}
	if _, _, err := s.Read(ctx, uint64(len(ready)+len(data))); err != io.EOF {
		t.Fatalf("read after stop: %v", err)
	}
}
