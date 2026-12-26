import { Stream, type WailsSocket } from "../../runtime";

type Output = {
  write: (bytes: Uint8Array, consumed: () => void, start: bigint) => void;
  truncated: (lost: bigint) => void;
  exited: () => void;
  online: (connected: boolean) => void;
  warn: (message: string) => void;
};

export function connect(runId: string, output: Output) {
  let input: WailsSocket | undefined;
  let reader: WailsSocket | undefined;
  let disposed = false;
  let ready = false;
  let timer: number | undefined;
  let offset = 0n;
  let writing = false;
  let pending = "";
  let awaitingAck = false;

  function close() {
    ready = false;
    const sockets = [input, reader];
    input = reader = undefined;
    for (const socket of sockets) socket?.close();
  }

  function dispose() {
    disposed = true;
    clearTimeout(timer);
    close();
  }

  function reconnect() {
    close();
    if (pending || awaitingAck) output.warn("输入可能未送达，已丢弃待发送内容");
    pending = "";
    awaitingAck = false;
    output.online(false);
    timer = window.setTimeout(open, 800);
  }

  function sendNext() {
    if (!pending || awaitingAck || !input || !ready) return;
    // 每批至多 4096 个 UTF-16 单元，保留完整代理对并限制 UTF-8 帧大小。
    let end = Math.min(pending.length, 4096);
    if (end < pending.length && /[\uD800-\uDBFF]/.test(pending[end - 1])) end--;
    input.send(JSON.stringify({ runId, text: pending.slice(0, end) }));
    pending = pending.slice(end);
    awaitingAck = true;
  }

  function send(text: string) {
    if (disposed) return;
    if (!ready || pending.length + text.length > 256 * 1024) {
      output.warn(
        ready ? "输入过长，请分段粘贴" : "终端尚未连接，本次输入未发送",
      );
      return;
    }
    pending += text;
    sendNext();
  }

  function pull() {
    if (ready && !writing)
      reader?.send(JSON.stringify({ runId, offset: offset.toString() }));
  }

  function open() {
    const a = (input = Stream("terminal-input"));
    const b = (reader = Stream("terminal-output"));
    let opened = 0;
    a.onopen = b.onopen = () => {
      if (input !== a || ++opened !== 2) return;
      ready = true;
      output.online(true);
      pull();
    };
    a.onclose = b.onclose = () => {
      if (input === a) reconnect();
    };
    a.onmessage = ({ data }) => {
      if (input !== a) return;
      if (
        !awaitingAck ||
        !(data instanceof ArrayBuffer) ||
        data.byteLength !== 1 ||
        new Uint8Array(data)[0] !== 1
      )
        return reconnect();
      awaitingAck = false;
      sendNext();
    };
    b.onmessage = ({ data }) => {
      if (reader !== b) return;
      if (writing || !(data instanceof ArrayBuffer) || data.byteLength < 8)
        return reconnect();
      const start = new DataView(data).getBigUint64(0);
      if (start < offset) return reconnect();
      if (start > offset) output.truncated(start - offset);
      if (data.byteLength === 8) {
        dispose();
        output.exited();
        return;
      }
      const bytes = new Uint8Array(data, 8);
      writing = true;
      output.write(
        bytes,
        () => {
          // 旧连接关闭后仍等待已交给 xterm 的写入完成，新连接从该位置继续。
          writing = false;
          offset = start + BigInt(bytes.length);
          pull();
        },
        start,
      );
    };
  }

  open();
  return { send, dispose };
}
