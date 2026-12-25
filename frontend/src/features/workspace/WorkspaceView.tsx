import { useEffect, useRef, useState } from "react";
import {
  CircleAlert,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Plus,
  RefreshCw,
  Unlink,
} from "lucide-react";
import type { Workspace } from "../../../bindings/workbench/internal/desktop";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogAction,
} from "../../components/ui/alert-dialog";
import { useWorkspaces } from "./useWorkspaces";

function RemoveReference({
  item,
  disabled,
  onRemove,
}: {
  item: Workspace;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <AlertDialog>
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
          工作台将清除该工作区的配置。目录及其中的文件会保留。
        </AlertDialogDescription>
        <div className="flex justify-end gap-2">
          <AlertDialogCancel className="button">取消</AlertDialogCancel>
          <AlertDialogAction className="button destructive" onClick={onRemove}>
            确认移除
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Welcome({ add, busy }: { add: () => void; busy: boolean }) {
  return (
    <section className="m-auto px-6 pb-10 text-center">
      <div aria-hidden className="illustration mx-auto grid place-items-center">
        <div className="folder">
          <Plus size={22} />
        </div>
      </div>
      <h1 className="font-semibold text-xl">添加第一个工作区</h1>
      <p className="mt-2 mb-5 text-muted">
        选择一个本地目录。工作台会保留目录中的原有文件。
      </p>
      <button disabled={busy} onClick={add} className="button primary">
        <FolderPlus size={16} />
        选择目录
      </button>
    </section>
  );
}

export function WorkspaceView() {
  const { items, current, busy, error, refresh, choose, remove, select } =
    useWorkspaces();
  const [open, setOpen] = useState(true);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, current]);
  const add = () => choose();
  return (
    <div className="flex h-screen overflow-hidden">
      <nav className="bg-rail border-r p-2">
        <button
          className="icon size-9"
          title="工作区"
          aria-label="工作区"
          aria-controls="workspaces"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Layers size={20} />
        </button>
      </nav>
      <aside
        id="workspaces"
        hidden={!open}
        className="bg-panel border-r w-[clamp(180px,23vw,264px)] shrink-0"
      >
        <header className="bar justify-between pl-4 pr-2">
          <h2 className="font-semibold">工作区</h2>
          <button
            className="icon size-7"
            title="添加工作区"
            aria-label="添加工作区"
            disabled={busy || !items}
            onClick={add}
          >
            <Plus size={17} />
          </button>
        </header>
        <ul className="p-2 overflow-auto h-[calc(100%-44px)]">
          {items?.map((item) => {
            const selected = current?.id === item.id;
            return (
              <li key={item.id}>
                <button
                  ref={selected ? active : null}
                  className="row"
                  aria-current={selected}
                  title={item.path}
                  disabled={busy}
                  onClick={() => select(item.id)}
                >
                  {selected ? <FolderOpen size={16} /> : <Folder size={16} />}
                  <span className="truncate">{item.name}</span>
                  {!item.available && (
                    <CircleAlert
                      size={14}
                      className="text-warning ml-auto"
                      aria-label="目录不可用"
                    />
                  )}
                </button>
              </li>
            );
          })}
          {items?.length === 0 && (
            <li className="px-2 py-1 text-muted text-xs">暂无工作区</li>
          )}
        </ul>
      </aside>
      <main className="flex flex-col flex-1 min-w-0" aria-busy={busy}>
        <header className="bar px-4 gap-2 text-muted">
          <span>Workbench</span>
          {current && (
            <>
              <span aria-hidden className="opacity-50">
                /
              </span>
              <span className="truncate text-ink">{current.name}</span>
            </>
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
        <div className="flex flex-col flex-1 overflow-auto">
          {error && (
            <div
              role="alert"
              className="text-danger bg-panel border-b py-3 px-5 break-all"
            >
              {error}
            </div>
          )}
          {!items ? (
            <div className="m-auto text-muted">
              {error ? (
                <button className="button" onClick={refresh}>
                  重新加载
                </button>
              ) : (
                "正在加载工作区…"
              )}
            </div>
          ) : !current ? (
            <Welcome add={add} busy={busy} />
          ) : (
            <section className="w-full max-w-3xl mx-auto p-[6%]">
              <div className="flex items-center gap-3">
                <div className="grid place-items-center size-10 shrink-0 rounded-xl bg-selected text-accent">
                  <FolderOpen size={22} />
                </div>
                <h1 className="text-xl font-semibold break-all">
                  {current.name}
                </h1>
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
                  onRemove={() => remove(current)}
                />
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
