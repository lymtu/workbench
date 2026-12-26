import { useEffect, useRef } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import {
  Plus,
  RefreshCw,
  Pin,
  X,
  Terminal,
  GitBranch,
  Settings2,
} from "lucide-react";
import * as Menu from "@radix-ui/react-dropdown-menu";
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
  groups?: { id: string; name: string }[];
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
  groups,
  states,
  addTerminal,
  closeTerminal,
}: Props) {
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [view?.id, view?.active, terminals]);
  return (
    <header className="bar pr-2 gap-2 bg-panel text-muted">
      {current && view && view.tabs.length ? (
        <Tabs.List
          aria-label="工作区标签"
          className="flex h-full overflow-x-auto"
        >
          {view.tabs.map((tab) => {
            const { target, pinned } = tab;
            const state = isTerminal(tab)
              ? terminals.get(terminalKey(current.id, tab.target))
              : undefined;
            const service = services?.find(
              (s) =>
                target === "service:" + s.id || target === "config:" + s.id,
            );
            const run = service && states?.get(service.id);
            const label =
              target === "vcs"
                ? "版本管理"
                : target.startsWith("group:")
                  ? "服务组 · " +
                    (groups?.find((g) => target === "group:" + g.id)?.name ??
                      "加载中")
                  : service
                    ? isService(tab)
                      ? (run?.runId && run.title) || service.command
                      : "配置 · " + service.command
                    : target === "workspace"
                      ? "工作区配置"
                      : target === "shell"
                        ? "Shell 路径"
                        : state && "session" in state
                          ? state.session.title
                          : "终端";
            return (
              <div
                key={target}
                ref={target === view.active ? selected : null}
                className={
                  "flex shrink-0 items-center border-r pr-2 " +
                  (view.active === target
                    ? "bg-surface text-ink shadow-[inset_0_2px_var(--color-accent)]"
                    : "")
                }
              >
                <Tabs.Trigger
                  value={target}
                  className="flex h-full items-center gap-2 px-3 focus-visible:-outline-offset-2"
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
                  ) : target === "workspace" ||
                    target.startsWith("config:") ||
                    target.startsWith("group:") ? (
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
                </Tabs.Trigger>
                <button
                  className="icon size-5"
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
                </button>
              </div>
            );
          })}
        </Tabs.List>
      ) : (
        <span className="pl-4 truncate">{current?.name ?? "Workbench"}</span>
      )}
      {current && (
        <Menu.Root modal={false}>
          <Menu.Trigger
            aria-label="新建标签"
            title="新建标签"
            disabled={busy}
            className="icon size-7 data-[state=open]:bg-selected"
          >
            <Plus size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="start"
              sideOffset={5}
              className="min-w-36 border shadow-lg rounded-lg p-1 bg-surface"
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <Menu.Item
                disabled={busy || !current.available}
                className="flex items-center gap-2 rounded-md px-3 py-1.5 outline-none cursor-pointer data-highlighted:bg-selected data-disabled:text-muted data-disabled:cursor-default"
                onSelect={addTerminal}
              >
                <Terminal size={15} />
                终端
              </Menu.Item>
              <Menu.Item
                disabled={busy || !current.available}
                className="flex items-center gap-2 rounded-md px-3 py-1.5 outline-none cursor-pointer data-highlighted:bg-selected data-disabled:text-muted data-disabled:cursor-default"
                onSelect={() =>
                  dispatch({ type: "vcs", id: current.id, target: "vcs" })
                }
              >
                <GitBranch size={15} />
                版本管理
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}
      <button
        className="icon size-7 ml-auto"
        disabled={busy}
        title="刷新工作区"
        aria-label="刷新工作区"
        onClick={refresh}
      >
        <RefreshCw size={14} />
      </button>
    </header>
  );
}
