import { useLayoutEffect, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { FolderOpen, Unlink, Terminal } from "lucide-react";
import type { Workspace } from "../../../bindings/workbench/internal/desktop";
import { AppShell, type useAppShell } from "./AppShell";
import { ServiceSettings } from "../service/ServiceSettings";
import type { WorkspaceServices } from "../service/useServices";
import type { Editors } from "./useExitFlush";
import { removalTasks, type Session } from "../terminal/session";
import { useConfig } from "./useConfig";
import type { ConfigTab } from "./layout";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogAction,
} from "../../components/ui/alert-dialog";
function RemoveReference({
  item,
  disabled,
  onRemove,
}: {
  item: Workspace;
  disabled: boolean;
  onRemove: (runIds: string[]) => void;
}) {
  const [tasks, setTasks] = useState<Session[]>();
  const [error, setError] = useState("");
  const request = useRef(0);
  async function preview(open: boolean) {
    const version = ++request.current;
    setTasks(undefined);
    setError("");
    if (!open) return;
    try {
      const list = await removalTasks(item.id);
      if (request.current === version) setTasks(list);
    } catch (err) {
      if (request.current === version)
        setError("读取任务失败 · " + String(err));
    }
  }
  return (
    <AlertDialog onOpenChange={preview}>
      <AlertDialogTrigger className="button text-danger" disabled={disabled}>
        <Unlink size={14} />
        移除引用
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle className="font-semibold text-base">
          移除工作区引用？
        </AlertDialogTitle>
        <AlertDialogDescription className="my-4 text-muted">
          <span className="block font-mono mb-3 text-ink break-all">
            {item.path}
          </span>
          {error && (
            <span role="alert" className="block text-danger mb-3 break-all">
              {error}
            </span>
          )}
          {!tasks && !error && (
            <span className="block mb-3">正在检查运行中的任务…</span>
          )}
          {tasks && tasks.length > 0 && (
            <span className="block mb-3 text-warning break-all">
              将停止以下 {tasks.length} 个任务
              {tasks.map((task) => (
                <span className="block font-mono" key={task.runId}>
                  {task.title}
                </span>
              ))}
            </span>
          )}
          工作台将清除该工作区的配置和工作台保存的服务日志。目录及其中的文件会保留。
        </AlertDialogDescription>
        <div className="flex justify-end gap-2">
          <AlertDialogCancel className="button">取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={disabled || !tasks}
            className="button destructive"
            onClick={() => tasks && onRemove(tasks.map((task) => task.runId))}
          >
            确认移除
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConfigPage({
  current,
  busy,
  choose,
  remove,
  tab,
  jump,
  editors,
  onScroll,
  book,
  appShell,
  openService,
  locate,
}: {
  current: Workspace;
  busy: boolean;
  choose: (target: Workspace) => void;
  remove: (target: Workspace, runIds: string[]) => void;
  tab?: ConfigTab;
  jump?: symbol;
  editors: Editors;
  book?: WorkspaceServices;
  appShell: ReturnType<typeof useAppShell>;
  locate: (id: string) => void;
  openService: (id: string) => void;
  onScroll: (top: number) => void;
}) {
  const config = useConfig(current.id, !!tab);
  useLayoutEffect(() => {
    editors.set(current.id, { name: current.name, flush: config.flush });
    return () => {
      editors.delete(current.id);
    };
  }, [editors, current.id, current.name, config.flush]);
  const page = useRef<HTMLDivElement>(null);
  const lastJump = useRef<symbol | undefined>(undefined);
  useLayoutEffect(() => {
    if (!page.current || !tab) return;
    const section = page.current.querySelector(
      '[data-config="' + tab.target + '"]',
    );
    if (section && jump && lastJump.current !== jump) {
      lastJump.current = jump;
      section.scrollIntoView?.({ block: "start" });
      section.animate?.(
        [
          { backgroundColor: "var(--color-selected)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 1100 },
      );
      onScroll(page.current.scrollTop);
    } else {
      page.current.scrollTop = tab.scrollTop;
    }
  }, [tab?.target, jump, !!book?.saved]);
  if (!tab) return null;
  return (
    <Tabs.Content
      value={tab.target}
      ref={page}
      className="flex-1 overflow-auto focus:outline-none"
      onScroll={(e) => onScroll(e.currentTarget.scrollTop)}
    >
      <div className="w-full max-w-3xl mx-auto px-[6%] py-8">
        <section
          className="-mx-4 px-4 py-4 rounded-lg scroll-mt-8"
          data-config="workspace"
        >
          <div className="flex items-center gap-3">
            <div className="grid place-items-center size-10 shrink-0 rounded-xl bg-selected text-accent">
              <FolderOpen size={22} />
            </div>
            <h1 className="text-xl font-semibold break-all">{current.name}</h1>
          </div>
          <div className="mt-8 border-b pb-3 flex items-center gap-3 justify-between flex-wrap">
            <h2 className="font-medium">本地目录</h2>
            <span
              className={
                current.available
                  ? "text-muted text-xs"
                  : "text-warning text-xs"
              }
            >
              <span
                className={
                  "inline-block size-1.5 rounded-full mr-2 align-middle " +
                  (current.available ? "bg-success" : "bg-warning")
                }
              />
              {current.available ? "可用" : "目录不可用"}
            </span>
          </div>
          <p className="font-mono py-4 break-all whitespace-pre-wrap select-text">
            {current.path}
          </p>
          {!current.available && (
            <p className="mb-4 text-warning">
              无法访问此目录。请检查访问权限，或重新定位到新的目录。
            </p>
          )}
          <div className="flex gap-2 flex-wrap">
            <button
              className="button"
              disabled={busy}
              onClick={() => choose(current)}
            >
              <FolderOpen size={15} />
              重新定位
            </button>
            <RemoveReference
              key={current.id}
              item={current}
              disabled={busy}
              onRemove={(runIds) => remove(current, runIds)}
            />
          </div>
        </section>
        <section
          data-config="shell"
          className="rounded-lg -mx-4 px-4 py-4 mt-3 scroll-mt-8"
        >
          <div className="flex items-center gap-2 pb-3 border-b">
            <Terminal size={15} className="text-muted" />
            <h2 className="font-medium">
              <label htmlFor="shell">Shell 路径</label>
            </h2>
            <span role="status" className="ml-auto text-xs text-muted">
              {config.saving
                ? "正在保存…"
                : config.error
                  ? ""
                  : !config.ready
                    ? "正在加载…"
                    : config.dirty
                      ? "待保存"
                      : "已保存"}
            </span>
          </div>
          <p className="text-muted mt-4 mb-2" id="shell-hint">
            填写可执行文件的绝对路径。留空时使用应用默认 Shell。
          </p>
          <input
            id="shell"
            type="text"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            placeholder="例如 /bin/zsh"
            className="w-full font-mono bg-panel border rounded-md px-3 py-2 focus:outline-accent aria-invalid:border-danger"
            disabled={!config.ready || busy}
            aria-invalid={!!config.error}
            aria-describedby="shell-hint shell-error"
            value={config.draft}
            onChange={(e) => config.edit(e.target.value)}
            onBlur={config.flush}
          />
          {config.error && (
            <div
              role="alert"
              id="shell-error"
              className="text-danger flex items-center gap-2 mt-2"
            >
              <span className="break-all select-text">{config.error}</span>
              {!config.ready ? (
                <button className="button shrink-0" onClick={config.load}>
                  重试加载
                </button>
              ) : (
                (!config.draft || config.draft.startsWith("/")) && (
                  <button className="button shrink-0" onClick={config.flush}>
                    重试保存
                  </button>
                )
              )}
            </div>
          )}
          <AppShell shell={appShell} disabled={busy} />
        </section>
        {book && (
          <ServiceSettings
            book={book}
            disabled={busy}
            open={openService}
            locate={locate}
          />
        )}
      </div>
    </Tabs.Content>
  );
}
