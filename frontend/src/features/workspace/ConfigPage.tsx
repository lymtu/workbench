import { useLayoutEffect, useRef, useState } from "react";
import { TabsContent } from "@/components/ui/tabs";
import { FolderOpen, Unlink, Terminal } from "lucide-react";
import type { Workspace } from "../../../bindings/workbench/internal/desktop";
import { Button } from "@/components/ui/button";
import { ConfigDialog, ExitError } from "./ConfigDialog";
import { PathField } from "./PathField";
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
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="text-danger"
          disabled={disabled}
        >
          <Unlink size={14} />
          移除引用
        </Button>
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
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            disabled={disabled || !tasks}
            variant="destructive"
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
  exitError,
  busy,
  choose,
  remove,
  tab,
  jump,
  editors,
  onScroll,
  book,
  openService,
  locate,
}: {
  current: Workspace;
  exitError: string;
  busy: boolean;
  choose: (target: Workspace) => void;
  remove: (target: Workspace, runIds: string[]) => void;
  tab?: ConfigTab;
  jump?: symbol;
  editors: Editors;
  book?: WorkspaceServices;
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
    <ExitError value={exitError}>
      <TabsContent
        value={tab.target}
        ref={page}
        className="flex-1 overflow-auto focus:outline-none"
        onScroll={(e) => onScroll(e.currentTarget.scrollTop)}
      >
        <div className="w-full max-w-4xl mx-auto px-[5%] py-5">
          <section
            className="-mx-4 px-4 py-4 rounded-lg scroll-mt-8"
            data-config="workspace"
          >
            <div className="flex items-center gap-3">
              <div className="grid place-items-center size-10 shrink-0 rounded-xl bg-selected text-accent">
                <FolderOpen size={22} />
              </div>
              <h1 className="text-xl font-semibold break-all">
                {current.name}
              </h1>
            </div>
            <div className="mt-5 flex items-center gap-3 justify-between flex-wrap">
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
            <p className="font-mono py-2 text-muted break-all whitespace-pre-wrap select-text">
              {current.path}
            </p>
            {!current.available && (
              <p className="mb-4 text-warning">
                无法访问此目录。请检查访问权限，或重新定位到新的目录。
              </p>
            )}
            <div className="flex gap-2 flex-wrap">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => choose(current)}
              >
                <FolderOpen size={15} />
                重新定位
              </Button>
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
            className="rounded-lg -mx-4 px-4 pb-5 scroll-mt-8"
          >
            <div className="flex items-center gap-2 border-t pt-4">
              <Terminal size={15} className="text-muted" />
              <h2 className="mr-auto font-medium">Shell 路径</h2>
              <ConfigDialog
                title="编辑 Shell 路径"
                disabled={!config.ready || busy}
                {...config}
              >
                <div className="space-y-2">
                  <p>Shell 路径</p>
                  <PathField
                    label="Shell 路径"
                    value={config.draft}
                    onChange={config.edit}
                    placeholder="例如 /bin/zsh"
                  />
                  <p className="text-muted text-xs">
                    填写可执行文件的绝对路径。留空时使用应用默认 Shell。
                  </p>
                </div>
              </ConfigDialog>
            </div>
            {config.ready ? (
              <p className="text-muted font-mono break-all select-text mt-1">
                {config.saved?.shell || "继承应用默认 Shell"}
              </p>
            ) : config.error ? (
              <div role="alert" className="text-danger break-all">
                {config.error}{" "}
                <Button variant="outline" size="sm" onClick={config.load}>
                  重试加载
                </Button>
              </div>
            ) : (
              <p className="text-muted">正在加载…</p>
            )}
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
      </TabsContent>
    </ExitError>
  );
}
