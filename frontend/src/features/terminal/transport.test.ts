// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WailsSocket } from "../../runtime";
import { connect } from "./transport";

const sockets = vi.hoisted(() => new Map<string, WailsSocket>());
vi.mock("../../runtime", () => ({
  Stream(name: string) {
    const socket: WailsSocket = {
      onopen: null,
      onclose: null,
      onmessage: null,
      send: vi.fn(),
      close: vi.fn(),
    };
    sockets.set(name, socket);
    return socket;
  },
}));

function open() {
  const input = sockets.get("terminal-input")!;
  const reader = sockets.get("terminal-output")!;
  input.onopen?.();
  reader.onopen?.();
  return { input, reader };
}
function frame(start: bigint, ...bytes: number[]) {
  const data = new ArrayBuffer(8 + bytes.length);
  new DataView(data).setBigUint64(0, start);
  new Uint8Array(data, 8).set(bytes);
  return { data };
}
function setup() {
  const output = {
    online: vi.fn(),
    warn: vi.fn(),
    exited: vi.fn(),
    truncated: vi.fn(),
    write: vi.fn<(data: Uint8Array, done: () => void, start: bigint) => void>(),
  };
  const stream = connect("abc", output);
  return { output, stream, ...open() };
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  sockets.clear();
  vi.useRealTimers();
});

it("大偏移按字节补读，重连后等待旧写入回调，忽略旧包，读完尾部才退出", () => {
  const { output, reader, input, stream } = setup();
  expect(reader.send).toHaveBeenCalledWith('{"runId":"abc","offset":"0"}');
  const offset = 2n ** 54n + 1n;
  reader.onmessage?.(frame(offset, 0xe4, 0xb8));
  expect(output.truncated).toHaveBeenCalledWith(offset);
  expect(output.write.mock.calls[0][2]).toBe(offset);
  expect(output.write.mock.calls[0][0]).toEqual(new Uint8Array([0xe4, 0xb8]));
  expect(reader.send).toHaveBeenCalledTimes(1);
  reader.onclose?.();
  expect(input.close).toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  const next = open();
  reader.onmessage?.(frame(0n));
  expect(next.reader.send).not.toHaveBeenCalled();
  output.write.mock.calls[0][1]();
  expect(next.reader.send).toHaveBeenCalledWith(
    JSON.stringify({ runId: "abc", offset: String(offset + 2n) }),
  );
  next.reader.onmessage?.(frame(offset + 2n, 0xad));
  output.write.mock.calls[1][1]();
  expect(output.truncated).toHaveBeenCalledTimes(1);
  expect(output.exited).not.toHaveBeenCalled();
  next.reader.onmessage?.(frame(offset + 3n));
  expect(output.exited).toHaveBeenCalledTimes(1);
  stream.send("unused");
  expect(next.input.send).not.toHaveBeenCalled();
  expect(next.input.close).toHaveBeenCalled();
});

it("输入等待确认且不切开代理对，断线后不重放未确认内容，卸载后停止重连", () => {
  const { input, stream, output } = setup();
  const head = "中".repeat(4095);
  stream.send(head + "🙌");
  stream.send("echo");
  expect(input.send).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify({ runId: "abc", text: head }),
  );
  input.onmessage?.({ data: new Uint8Array([1]).buffer });
  expect(input.send).toHaveBeenLastCalledWith(
    JSON.stringify({ runId: "abc", text: "🙌echo" }),
  );
  stream.send("more");
  input.onclose?.();
  expect(output.warn).toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  const next = open();
  expect(next.input.send).not.toHaveBeenCalled();
  stream.send("ok");
  expect(next.input.send).toHaveBeenCalledExactlyOnceWith(
    '{"runId":"abc","text":"ok"}',
  );
  next.input.onclose?.();
  stream.dispose();
  vi.advanceTimersByTime(1000);
  expect(sockets.get("terminal-input")).toBe(next.input);
});
