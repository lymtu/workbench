package terminal

import (
	"bytes"
	"context"
	"os"
	"os/exec"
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
			previous := &Session{}
			previous.output.append([]byte("ready\r\nfirst\r\ngot:first\r\n" + tc.suffix))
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
			if boundary > uint64(len(data)) || !bytes.Equal(data[boundary:], []byte("second\r\n")) {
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
term.write(require("node:fs").readFileSync(0), () => {
  assert.deepEqual(term.modes, defaults);
  const buffer = term.buffer.active;
  assert.equal(buffer.type, "normal");
  const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
  assert.deepEqual(lines.slice(0,3), ["ready", "first", "got:first"]);
  assert.equal(lines.length, 5);
  assert.match(lines[3], /^── .+ 重新启动 ──$/);
  assert.equal(lines[4], "second");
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
