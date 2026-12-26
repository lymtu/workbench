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
        <button
          className="row min-w-0 py-2"
          title={name}
          aria-label={name}
          onClick={open}
        >
          <Folder size={16} />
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
          <span
            className={
              "shrink-0 text-xs tabular-nums " +
              (running ? "text-success" : "text-muted")
            }
          >
            {book.snapshot ? running + " 运行中" : "—"}
          </span>
        </button>
        <button
          className="icon size-7"
          aria-label={(expanded ? "收起 " : "展开 ") + name}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRight size={15} className={expanded ? "rotate-90" : ""} />
        </button>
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
          <Layers size={16} className="text-accent" />
          Workbench
        </h1>
        <button
          className="icon size-7"
          title="刷新"
          aria-label="刷新"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
        </button>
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
        <ul className="px-2 py-2">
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
        <button
          className="row w-auto mb-0"
          onClick={() => act(() => api.ShowMain(""))}
        >
          <PanelsTopLeft size={14} />
          打开主面板
        </button>
        <button
          className="row w-auto mb-0 text-muted"
          onClick={() => act(() => api.Quit())}
        >
          <Power size={14} />
          退出 Workbench
        </button>
      </footer>
    </main>
  );
}
