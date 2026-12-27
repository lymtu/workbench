import { useLayoutEffect, useRef } from "react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  Plus,
  RefreshCw,
  Pin,
  X,
  Terminal,
  GitBranch,
  Settings2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { terminalKey, type TerminalState } from "./useTerminals";
import {
  isTerminal,
  isService,
  isConfig,
  type TerminalTarget,
  type WorkspaceViewState,
} from "./layout";
import type { useWorkspaces } from "./useWorkspaces";

type Props = Pick<
  ReturnType<typeof useWorkspaces>,
  "current" | "busy" | "dispatch" | "refresh"
> & {
  view?: WorkspaceViewState;
  states?: Map<string, { title: string; runId: string }>;
  services?: { id: string; command: string }[];
  terminals: Map<string, TerminalState>;
  addTerminal: () => void;
  closeTerminal: (target: TerminalTarget) => void;
};

export function WorkspaceTabs({
  current,
  busy,
  dispatch,
  refresh,
  view,
  terminals,
  services,
  states,
  addTerminal,
  closeTerminal,
}: Props) {
  const selected = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tab = selected.current;
    const list = tab?.parentElement;
    if (!tab || !list) return;
    // 只移动标签栏，避免 scrollIntoView 连带滚动外层面板。
    const reveal = () => {
      const bounds = list.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left;
      else if (item.right > bounds.right)
        list.scrollLeft += item.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const child of list.children) observer.observe(child);
    return () => observer.disconnect();
  }, [view?.id, view?.active, view?.tabs]);
  return (
    <header className="window-bar flex-1 min-w-0 flex items-center pr-2 gap-2 text-muted">
      {current && view && view.tabs.length ? (
        <TabsList
          aria-label="工作区标签"
          className="workspace-tabs flex min-w-0 justify-start gap-1 p-0.5 rounded-none"
          onWheel={(event) => {
            if (event.deltaX || event.ctrlKey || event.shiftKey) return;
            const list = event.currentTarget;
            if (list.scrollWidth <= list.clientWidth) return;
            const unit =
              event.deltaMode === 1
                ? list.clientHeight
                : event.deltaMode === 2
                  ? list.clientWidth
                  : 1;
            list.scrollLeft += event.deltaY * unit;
          }}
        >
          {view.tabs.map((tab) => {
            const { target, pinned } = tab;
            const state = isTerminal(tab)
              ? terminals.get(terminalKey(current.id, tab.target))
              : undefined;
            const service = services?.find((s) => target === "service:" + s.id);
            const run = service && states?.get(service.id);
            const label = isConfig(tab)
              ? "工作区配置"
              : target === "vcs"
                ? "版本管理"
                : isService(tab)
                  ? (run?.runId && run.title) || service?.command || "服务终端"
                  : state && "session" in state
                    ? state.session.title
                    : "终端";
            return (
              <div
                key={target}
                ref={target === view.active ? selected : null}
                className={
                  "flex h-7 max-w-full shrink-0 items-center rounded-md pr-1 " +
                  (view.active === target
                    ? "bg-surface text-ink shadow-xs ring-1 ring-line"
                    : "hover:bg-rail")
                }
              >
                <TabsTrigger
                  value={target}
                  className="min-w-0 after:hidden group-data-[variant=default]/tabs-list:data-[state=active]:shadow-none data-[state=active]:bg-transparent gap-2 pl-2.5 pr-1"
                  disabled={busy}
                  title={pinned ? label : "双击固定标签"}
                  onClick={(event) => {
                    // Radix 在按下时聚焦标签，重复点击活动终端也应回到输入区。
                    if (!isTerminal(tab) && !isService(tab)) return;
                    const panel =
                      event.currentTarget.getAttribute("aria-controls");
                    if (panel)
                      document
                        .getElementById(panel)
                        ?.querySelector("textarea")
                        ?.focus();
                  }}
                  onDoubleClick={() =>
                    isConfig(tab) &&
                    dispatch({
                      type: "open",
                      id: current.id,
                      target: tab.target,
                      pin: true,
                    })
                  }
                >
                  {target === "vcs" ? (
                    <GitBranch size={15} />
                  ) : isConfig(tab) ? (
                    <Settings2 size={15} />
                  ) : (
                    <Terminal size={15} />
                  )}
                  <span
                    className={
                      "max-w-52 truncate " + (pinned ? "font-medium" : "italic")
                    }
                  >
                    {label}
                  </span>
                  {pinned && isConfig(tab) && (
                    <Pin size={12} className="text-muted" aria-label="已固定" />
                  )}
                </TabsTrigger>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={"关闭 " + label}
                  disabled={busy || (isTerminal(tab) && !state)}
                  onClick={() =>
                    isTerminal(tab)
                      ? closeTerminal(tab.target)
                      : dispatch({
                          type: "close",
                          id: current.id,
                          target,
                        })
                  }
                >
                  <X size={13} />
                </Button>
              </div>
            );
          })}
        </TabsList>
      ) : null}
      {current && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="新建标签"
              title="新建标签"
              disabled={busy}
              className="data-[state=open]:bg-selected"
            >
              <Plus size={16} />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            align="start"
            sideOffset={5}
            className="min-w-36 border shadow-lg rounded-lg p-1 bg-surface"
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <DropdownMenuItem
              disabled={busy || !current.available}
              onSelect={addTerminal}
            >
              <Terminal size={15} />
              终端
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || !current.available}
              onSelect={() =>
                dispatch({ type: "vcs", id: current.id, target: "vcs" })
              }
            >
              <GitBranch size={15} />
              版本管理
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="ml-auto"
        disabled={busy}
        title="刷新工作区"
        aria-label="刷新工作区"
        onClick={refresh}
      >
        <RefreshCw size={14} />
      </Button>
    </header>
  );
}
