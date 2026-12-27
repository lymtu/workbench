import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollText } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";

export function ServiceLog({
  workspace,
  id,
  disabled,
}: {
  workspace: string;
  id: string;
  disabled: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={disabled}>
          <ScrollText />
          查看历史日志
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl flex flex-col overflow-hidden">
        <DialogTitle>历史日志</DialogTitle>
        <DialogDescription>最近保存的输出（最多 256 KiB）</DialogDescription>
        <LogOutput workspace={workspace} id={id} />
      </DialogContent>
    </Dialog>
  );
}

function LogOutput({ workspace, id }: { workspace: string; id: string }) {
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

  useLayoutEffect(() => {
    void read();
  }, [workspace, id]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={loading}
        onClick={read}
      >
        {loading ? "正在读取…" : error ? "重试读取日志" : "刷新日志"}
      </Button>
      {error && (
        <p role="alert" className="text-danger break-all">
          {error}
        </p>
      )}
      {text !== undefined &&
        (text ? (
          <>
            <pre
              ref={output}
              tabIndex={0}
              aria-label="历史日志"
              className="select-text whitespace-pre-wrap break-all bg-panel border rounded-md p-3 h-[55vh] min-h-0 overflow-auto font-mono text-xs"
            >
              {text}
            </pre>
          </>
        ) : (
          <p className="text-muted">暂无已保存的日志</p>
        ))}
    </>
  );
}
