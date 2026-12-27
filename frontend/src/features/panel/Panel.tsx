import { useState } from "react";
import {
  ChevronRight,
  CircleAlert,
  Folder,
  Layers,
  Power,
  RefreshCw,
  PanelsTopLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import { ServiceRows } from "../service/ServiceControls";
import { usePanel, type PanelItem } from "./usePanel";

function WorkspaceRow({
  item,
  open,
  disabled,
}: {
  item: PanelItem;
  open: () => void;
  disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { name, available, services, groups, book } = item;
  const states = services.map((s) => book.snapshot?.states.get(s.id));
  const running = states.filter((s) => s?.status === "running").length;
  const issue = !available
    ? "目录不可用"
    : book.statusError ||
      (services.some(
        (s, i) =>
          book.failures.has(s.id) ||
          states[i]?.error ||
          states[i]?.status === "failed" ||
          states[i]?.warnings?.length,
      ) || groups.some((g) => book.groupErrors.has(g.id))
        ? "服务异常"
        : "");
  return (
    <li>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          className="h-9 min-w-0 flex-1 justify-start has-[>svg]:px-2"
          title={name}
          aria-label={name}
          onClick={open}
        >
          <Folder className="size-4 text-muted" />
          <span className="truncate font-medium">{name}</span>
          <span className="ml-auto" />
          {issue && (
            <span title={issue}>
              <CircleAlert
                size={14}
                aria-label={issue}
                className="text-warning"
              />
            </span>
          )}
          <Badge
            variant="secondary"
            className={cn(
              "tabular-nums font-normal text-muted",
              running > 0 && "bg-success/10 text-success",
            )}
          >
            {book.snapshot ? running + " 运行中" : "—"}
          </Badge>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted"
          aria-label={(expanded ? "收起 " : "展开 ") + name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRight
            className={cn(
              "size-3.5 transition-transform motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
        </Button>
      </div>
      {expanded && (
        <div className="ml-[17px] pl-1.5 border-l mb-2 pr-0.5">
          {!available && (
            <p className="text-xs px-2 text-warning">目录不可用</p>
          )}
          {book.statusError && (
            <p role="alert" className="text-xs text-danger px-2 break-all">
              {book.statusError}
            </p>
          )}
          {!services.length && !groups.length && (
            <p className="text-xs px-2 py-1 text-muted">暂无服务</p>
          )}
          <ServiceRows book={book} disabled={disabled || !!book.statusError} />
        </div>
      )}
    </li>
  );
}

export default function Panel() {
  const { items, error, refresh, loading } = usePanel();
  const [actionError, setActionError] = useState("");
  async function act(operation: () => Promise<void>) {
    setActionError("");
    try {
      await operation();
    } catch (err) {
      setActionError(String(err));
    }
  }
  return (
    <main className="flex h-screen flex-col overflow-hidden">
      <header className="bar justify-between pl-4 pr-2 bg-panel">
        <h1 className="flex items-center gap-2 font-semibold">
          <Layers className="size-5 rounded-md bg-primary p-0.5 text-primary-foreground" />
          Workbench
        </h1>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted"
          title="刷新"
          aria-label="刷新"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw
            className={cn("size-3.5", loading && "motion-safe:animate-spin")}
          />
        </Button>
      </header>
      <div className="flex flex-1 min-h-0 flex-col overflow-auto">
        {(actionError || error) && (
          <p role="alert" className="px-4 py-2 break-all text-danger">
            {actionError || error}
          </p>
        )}
        {!items && !error && (
          <p className="m-auto text-muted">正在读取工作区…</p>
        )}
        {items?.length === 0 && (
          <div className="m-auto text-center text-muted">
            <Folder className="mx-auto mb-2" size={24} />
            请在主面板添加工作区
          </div>
        )}
        <ul className="p-2 space-y-0.5">
          {items?.map((item) => (
            <WorkspaceRow
              key={item.id}
              item={item}
              disabled={!!error || loading}
              open={() => act(() => api.ShowMain(item.id))}
            />
          ))}
        </ul>
      </div>
      <footer className="border-t flex items-center justify-between px-2 py-1.5 bg-panel">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => act(() => api.ShowMain(""))}
        >
          <PanelsTopLeft size={14} />
          打开主面板
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted hover:text-danger"
          onClick={() => act(() => api.Quit())}
        >
          <Power size={14} />
          退出 Workbench
        </Button>
      </footer>
    </main>
  );
}
