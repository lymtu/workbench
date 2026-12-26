// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";

import type { connect } from "./transport";

const resizePTY = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: { ResizeTerminal: resizePTY },
}));
const send = vi.fn();
let output: Parameters<typeof connect>[1];
vi.mock("./transport", () => ({
  connect(_: string, sink: typeof output) {
    output = sink;
    return { send, dispose: vi.fn() };
  },
}));

// 保留 xterm 的真实写入和回滚逻辑，仅替代 jsdom 无法测量的渲染容器。
let terminal: Terminal;
let visibleRows = 6;
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    activate(t: Terminal) {
      terminal = t;
    }
    fit() {
      terminal.resize(80, visibleRows);
    }
    dispose() {}
  },
}));

afterEach(() => {
  cleanup();
  send.mockClear();
  resizePTY.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup() {
  visibleRows = 6;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const { TerminalScreen } = await import("./TerminalScreen");
  const { Terminal } = await import("@xterm/xterm");
  vi.spyOn(Terminal.prototype, "open").mockImplementation(() => {});
  vi.spyOn(Terminal.prototype, "focus").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    () => visibleRows * 20,
  );
  vi.stubGlobal("matchMedia", () => new EventTarget());
  let resized = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        resized = notify;
      }
      observe() {}
      disconnect() {}
    },
  );
  return { TerminalScreen, resize: () => resized() };
}

it("Shell 退出后缩小窗口及切回标签仍能看到最后一行，不再调整 PTY", async () => {
  const { TerminalScreen, resize: resized } = await setup();
  const { rerender } = render(<TerminalScreen runId="run" active />);
  const bytes = new TextEncoder().encode("1\r\n2\r\n3\r\n4\r\n5\r\ntail");
  await act(async () => {
    await new Promise<void>((done) => output.write(bytes, done, 0n));
    output.exited();
  });
  screen.getByText("Shell 已退出");
  expect(terminal.options.disableStdin).toBe(true);
  function checkTail() {
    expect(terminal.rows).toBe(visibleRows);
    const buffer = terminal.buffer.active;
    expect(
      buffer
        .getLine(buffer.viewportY + visibleRows - 1)
        ?.translateToString(true),
    ).toBe("tail");
  }
  checkTail();
  visibleRows = 4;
  resized();
  checkTail();
  rerender(<TerminalScreen runId="run" active={false} />);
  visibleRows = 0;
  resized();
  expect(terminal.rows).toBe(4);
  visibleRows = 3;
  rerender(<TerminalScreen runId="run" active />);
  checkTail();
  expect(resizePTY).toHaveBeenCalledExactlyOnceWith("run", 6, 80, false);
});

const query = "\x1b[6n";
const history = "ready\r\n" + query + "\x1b[?1000h";
const separator =
  "\x18\x1b[?1047l\x1b[?9;1000;1002;1003;1004;1006;1016;2004;2026l\x1b[!p\x1b[0m\x1b[65535;1H\r\n── 重新启动 ──\r\n";
const encode = (text: string) => new TextEncoder().encode(text);
function write(text: string, start: bigint) {
  return new Promise<void>((done) => output.write(encode(text), done, start));
}

it.each([true, false])(
  "历史解析禁用输入和查询回写，复位鼠标模式，仅响应本轮查询（跨帧 %s）",
  async (split) => {
    const { TerminalScreen } = await setup();
    const gap = 17n;
    const runStart = gap + BigInt(encode(history + separator).length);
    const { rerender } = render(
      <TerminalScreen service active runId="new" runStart={runStart} />,
    );
    act(() => output.truncated(gap));
    expect(terminal.options.disableStdin).toBe(true);
    if (split) {
      await write(history, gap);
      expect(send).not.toHaveBeenCalled();
      expect(terminal.modes.mouseTrackingMode).toBe("vt200");
      rerender(
        <TerminalScreen
          service
          active
          runId="new"
          runStart={runStart}
          readOnly
        />,
      );
      rerender(
        <TerminalScreen service active runId="new" runStart={runStart} />,
      );
      expect(terminal.options.disableStdin).toBe(true);
      await write(separator, gap + BigInt(encode(history).length));
      expect(send).not.toHaveBeenCalled();
      expect(terminal.options.disableStdin).toBe(false);
      await write(query, runStart);
    } else {
      await write(history + separator + query, gap);
    }
    expect(terminal.modes.mouseTrackingMode).toBe("none");
    expect(terminal.options.disableStdin).toBe(false);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^\x1b\[\d+;\d+R$/),
    );
  },
);
it.each([true, false])(
  "截断跨过历史后按当前只读状态恢复输入（只读 %s）",
  async (readOnly) => {
    const { TerminalScreen } = await setup();
    render(
      <TerminalScreen
        service
        active
        runId="new"
        runStart={20n}
        readOnly={readOnly}
      />,
    );
    act(() => output.truncated(50n));
    await write(query, 50n);
    expect(terminal.options.disableStdin).toBe(readOnly);
    expect(send).toHaveBeenCalledTimes(readOnly ? 0 : 1);
  },
);
