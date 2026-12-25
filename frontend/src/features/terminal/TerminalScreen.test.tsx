// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";

import type { connect } from "./transport";

const resizePTY = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: { ResizeTerminal: resizePTY },
}));
let output: Parameters<typeof connect>[1];
vi.mock("./transport", () => ({
  connect(_: string, sink: typeof output) {
    output = sink;
    return { send: vi.fn(), dispose: vi.fn() };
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("Shell 退出后缩小窗口及切回标签仍能看到最后一行，不再调整 PTY", async () => {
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
  const { rerender } = render(<TerminalScreen runId="run" active />);
  const bytes = new TextEncoder().encode("1\r\n2\r\n3\r\n4\r\n5\r\ntail");
  await act(async () => {
    await new Promise<void>((done) => output.write(bytes, done));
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
