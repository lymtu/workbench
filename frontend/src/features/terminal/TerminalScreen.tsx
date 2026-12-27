import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Button } from "@/components/ui/button";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";
import { connect } from "./transport";

function theme() {
  const css = getComputedStyle(document.body);
  return {
    background: css.getPropertyValue("--color-surface").trim(),
    foreground: css.getPropertyValue("--color-ink").trim(),
    cursor: css.getPropertyValue("--color-accent").trim(),
    selectionBackground: "#8876ef66",
  };
}

export function TerminalScreen({
  runId,
  active,
  readOnly = false,
  service = false,
  runStart = 0n,
  onReconnect,
}: {
  runId: string;
  active: boolean;
  readOnly?: boolean;
  service?: boolean;
  runStart?: bigint;
  onReconnect?: () => void;
}) {
  const inputDisabled = useRef(readOnly);
  const syncInput = useRef(() => {});
  const reconnect = useRef(onReconnect);
  useEffect(() => {
    reconnect.current = onReconnect;
    inputDisabled.current = readOnly;
    syncInput.current();
  }, [readOnly, onReconnect]);
  const host = useRef<HTMLDivElement>(null);
  const show = useRef<() => void>(() => {});
  const [status, setStatus] = useState("连接中…");
  const [warning, setWarning] = useState("");
  const [gap, setGap] = useState(0n);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const terminal = new Terminal({
      theme: theme(),
      fontFamily: "Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.22,
      scrollback: 3000,
      cursorBlink: true,
      linkHandler: { activate() {} },
    });
    let replaying = runStart > 0n;
    let exited = false;
    syncInput.current = () => {
      terminal.options.disableStdin =
        exited || replaying || inputDisabled.current;
    };
    syncInput.current();
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    const colors = matchMedia("(prefers-color-scheme: dark)");
    function updateColors() {
      terminal.options.theme = theme();
    }
    colors.addEventListener("change", updateColors);
    let disposed = false;
    let redraw = false;
    let resizing = false;
    let lastSize = "";
    async function resize() {
      if (
        disposed ||
        document.hidden ||
        !element?.clientWidth ||
        !element.clientHeight
      )
        return;
      fit.fit();
      if (exited || resizing || inputDisabled.current) return;
      const { rows, cols } = terminal;
      const size = rows + "x" + cols;
      if (!redraw && lastSize === size) return;
      resizing = true;
      const requestRedraw = redraw;
      redraw = false;
      try {
        await WorkspaceService.ResizeTerminal(runId, rows, cols, requestRedraw);
        lastSize = size;
      } catch (err) {
        if (!disposed && !exited && !inputDisabled.current)
          setWarning("调整终端尺寸失败 · " + String(err));
        return;
      } finally {
        resizing = false;
      }
      void resize();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    document.addEventListener("visibilitychange", resize);
    show.current = () => {
      void resize();
      terminal.focus();
    };
    let reconnecting = false;
    const stream = connect(runId, {
      online(connected) {
        if (connected && reconnecting) reconnect.current?.();
        reconnecting = !connected;
        setStatus(connected ? "" : "正在重新连接…");
      },
      warn: setWarning,
      write(data, consumed, start) {
        if (!replaying) return terminal.write(data, consumed);
        const end = start + BigInt(data.length);
        if (end < runStart) return terminal.write(data, consumed);
        // 同一帧可能跨运行边界。旧输出中的控制序列也会触发 onData，
        // 必须等 xterm 解析完历史与分隔线，再允许本轮查询回写。
        const split = runStart > start ? Number(runStart - start) : 0;
        function resume() {
          if (disposed) return;
          replaying = false;
          syncInput.current();
          if (split === data.length) consumed();
          else terminal.write(data.subarray(split), consumed);
        }
        if (split) terminal.write(data.subarray(0, split), resume);
        else resume();
      },
      truncated(lost) {
        terminal.reset();
        setGap((total) => total + lost);
        redraw = true;
        void resize();
      },
      exited() {
        exited = true;
        terminal.options.disableStdin = true;
        setStatus(service ? "" : "Shell 已退出");
      },
    });
    terminal.onData((text) => {
      if (!replaying && !exited && !inputDisabled.current) stream.send(text);
    });
    return () => {
      disposed = true;
      syncInput.current = () => {};
      document.removeEventListener("visibilitychange", resize);
      colors.removeEventListener("change", updateColors);
      observer.disconnect();
      stream.dispose();
      terminal.dispose();
    };
  }, [runId, service, runStart]);
  useEffect(() => {
    if (active) show.current();
  }, [active, runId]);
  return (
    <div className="flex flex-col flex-1 min-h-0">
      {(gap > 0n || warning) && (
        <div
          role="alert"
          className="bg-panel text-warning border-b px-4 py-1 flex items-center justify-between gap-2 break-all"
        >
          <span>
            {gap > 0n && "输出已截断 " + gap.toString() + " 字节。"}
            {warning}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setGap(0n);
              setWarning("");
              show.current();
            }}
          >
            知道了
          </Button>
        </div>
      )}
      <div className="flex-1 min-h-0 pl-4 py-3 pr-1 overflow-hidden">
        <div ref={host} className="size-full" />
      </div>
      {status && (
        <div role="status" className="text-muted bg-panel border-t px-4 py-1">
          {status}
        </div>
      )}
    </div>
  );
}
