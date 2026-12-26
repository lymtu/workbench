import { useLayoutEffect, useRef, useState } from "react";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";

export function ServiceLog({
  workspace,
  id,
}: {
  workspace: string;
  id: string;
}) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const output = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [text]);

  async function read() {
    setLoading(true);
    setError("");
    setText(undefined);
    try {
      const value = await WorkspaceService.ServiceLog(workspace, id);
      if (typeof value !== "string") throw new Error("日志内容无效");
      setText(value);
    } catch (err) {
      setError("读取历史日志失败 · " + String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2 items-center">
        <button className="button" disabled={loading} onClick={read}>
          {loading
            ? "正在读取…"
            : error
              ? "重试读取日志"
              : text === undefined
                ? "查看历史日志"
                : "刷新日志"}
        </button>
        {text !== undefined && (
          <button className="button" onClick={() => setText(undefined)}>
            收起日志
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger break-all">
          {error}
        </p>
      )}
      {text !== undefined &&
        (text ? (
          <>
            <p className="text-muted text-xs">最近保存的输出（最多 256 KiB）</p>
            <pre
              ref={output}
              tabIndex={0}
              aria-label="历史日志"
              className="select-text whitespace-pre-wrap break-all bg-panel border rounded-md p-3 max-h-72 overflow-auto font-mono text-xs"
            >
              {text}
            </pre>
          </>
        ) : (
          <p className="text-muted">暂无已保存的日志</p>
        ))}
    </div>
  );
}
