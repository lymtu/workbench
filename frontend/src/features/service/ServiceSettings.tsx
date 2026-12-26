import { ServiceLog } from "./ServiceLog";
import { GroupSettings } from "./GroupSettings";
import { useState, useEffect } from "react";
import { FolderOpen, Plus, Terminal, Trash2 } from "lucide-react";
import { v4 as uuid } from "uuid";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogAction,
} from "../../components/ui/alert-dialog";
import type { Definition } from "./configuration";
import type { WorkspaceServices } from "./useServices";
import { ServiceControls, ServiceMessage } from "./ServiceControls";
import { EnvironmentFields } from "./EnvironmentFields";
import { isActive } from "./runtime";

function ServiceFields({
  book,
  service: s,
  index,
  open,
  disabled,
}: {
  book: WorkspaceServices;
  service: Definition;
  index: number;
  open: (id: string) => void;
  disabled: boolean;
}) {
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const state = book.snapshot?.states.get(s.id);
  function change(fields: Partial<Definition>) {
    const draft = book.draft;
    if (draft?.services.some((item) => item.key === s.key))
      book.edit({
        ...draft,
        services: draft.services.map((item) =>
          item.key === s.key ? { ...item, ...fields } : item,
        ),
      });
  }
  function remove() {
    const draft = book.draft;
    if (draft)
      book.edit({
        ...draft,
        groups: draft.groups.map((g) =>
          g.serviceIds.includes(s.id)
            ? { ...g, serviceIds: g.serviceIds.filter((id) => id !== s.id) }
            : g,
        ),
        services: draft.services.filter((item) => item.key !== s.key),
      });
  }
  async function choose() {
    setSelecting(true);
    setError("");
    try {
      const dir = await WorkspaceService.ChooseServiceDirectory();
      if (typeof dir !== "string") throw new Error("目录路径无效");
      if (dir) change({ dir });
    } catch (err) {
      setError(String(err));
    } finally {
      setSelecting(false);
    }
  }
  return (
    <section
      data-config={"config:" + s.id}
      className="scroll-mt-6 rounded-lg border p-4 space-y-3"
    >
      <div className="flex items-center flex-wrap gap-2">
        <label htmlFor={"command-" + s.key} className="font-medium mr-auto">
          启动命令 {index + 1}
        </label>
        <ServiceControls
          book={book}
          id={s.id}
          startNew={() => book.startNew(s.key)}
          disabled={disabled || (!s.id && !!book.error)}
        />
        <button className="button" disabled={!s.id} onClick={() => open(s.id)}>
          <Terminal size={14} />
          查看终端
        </button>
        <AlertDialog>
          <AlertDialogTrigger
            className="icon size-7"
            aria-label="删除服务"
            title={isActive(state) ? "请先停止服务" : "删除服务"}
            disabled={disabled || !!book.pending.get(s.id) || isActive(state)}
          >
            <Trash2 size={15} />
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle className="font-semibold text-base">
              删除服务？
            </AlertDialogTitle>
            <AlertDialogDescription className="my-4 text-muted break-all">
              将移除服务配置、组内引用、关联的敏感值和工作台保存的服务日志，保留项目文件。
              <span className="font-mono block mt-2">{s.command}</span>
            </AlertDialogDescription>
            <div className="flex justify-end gap-2">
              <AlertDialogCancel className="button">取消</AlertDialogCancel>
              <AlertDialogAction
                className="button destructive"
                disabled={disabled || isActive(state)}
                onClick={remove}
              >
                确认删除
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <input
        autoFocus={!s.id}
        id={"command-" + s.key}
        className="field"
        placeholder="例如 pnpm dev"
        value={s.command}
        onChange={(e) => change({ command: e.target.value })}
      />
      {isActive(state) && (
        <p className="text-xs text-muted">启动配置的修改下次启动生效</p>
      )}
      <ServiceMessage book={book} id={s.id} />
      <details>
        <summary className="cursor-pointer text-muted hover:text-ink">
          高级配置
        </summary>
        <div className="mt-4 space-y-4">
          <div className="flex gap-2 items-end">
            <label className="flex-1 min-w-0">
              工作目录
              <input
                className="field mt-1"
                disabled={selecting}
                placeholder="工作区根目录"
                value={s.dir}
                onChange={(e) => change({ dir: e.target.value })}
              />
            </label>
            <button
              className="icon size-9"
              aria-label="选择工作目录"
              disabled={selecting}
              onClick={choose}
            >
              <FolderOpen size={16} />
            </button>
          </div>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <label className="block">
            服务 Shell
            <input
              className="field mt-1"
              placeholder="继承工作区 Shell"
              value={s.shell}
              onChange={(e) => change({ shell: e.target.value })}
            />
          </label>
          <EnvironmentFields
            env={s.environment}
            edit={(environment) => change({ environment })}
            base="服务工作目录"
          />
          <div className="border-t pt-3 flex gap-3 flex-wrap items-center">
            <label className="inline-flex gap-2 items-center">
              <input
                type="checkbox"
                checked={s.autoRestart}
                onChange={(e) =>
                  change({
                    autoRestart: e.target.checked,
                    maxRetries: s.maxRetries || 3,
                    retrySeconds: s.retrySeconds || 5,
                  })
                }
              />
              意外退出后自动重启
            </label>
            {s.autoRestart && (
              <>
                <label>
                  最多重试{" "}
                  <input
                    className="field w-17"
                    type="number"
                    min={1}
                    max={100}
                    value={s.maxRetries || ""}
                    onChange={(e) =>
                      change({ maxRetries: Number(e.target.value) })
                    }
                  />{" "}
                  次
                </label>
                <label>
                  间隔{" "}
                  <input
                    className="field w-22"
                    type="number"
                    min={1}
                    max={86400}
                    value={s.retrySeconds || ""}
                    onChange={(e) =>
                      change({ retrySeconds: Number(e.target.value) })
                    }
                  />{" "}
                  秒
                </label>
              </>
            )}
          </div>
          <div className="border-t pt-3 space-y-2">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={s.saveLogs}
                onChange={(e) => change({ saveLogs: e.target.checked })}
                aria-describedby={"logs-" + s.key}
              />
              保存服务日志
            </label>
            <p className="text-xs text-muted" id={"logs-" + s.key}>
              下次启动生效。程序输出和终端回显可能包含密码、密钥等敏感信息，开启后会以明文保存到本机。关闭后已有日志仍按应用设置清理。
            </p>
            {s.id && <ServiceLog key={s.id} workspace={book.id} id={s.id} />}
          </div>
        </div>
      </details>
    </section>
  );
}

export function ServiceSettings({
  book,
  disabled,
  locate,
  open,
}: {
  book: WorkspaceServices;
  disabled: boolean;
  locate: (id: string) => void;
  open: (id: string) => void;
}) {
  useEffect(() => () => book.endSecret(), [book]);
  const { draft } = book;
  if (!draft)
    return book.error ? (
      <div role="alert" className="text-danger">
        {book.error}{" "}
        <button className="button" onClick={() => book.load()}>
          重试加载
        </button>
      </div>
    ) : (
      <p>正在加载服务…</p>
    );
  function add() {
    if (!draft) return;
    book.edit({
      ...draft,
      services: [
        ...draft.services,
        {
          key: uuid(),
          id: "",
          command: "",
          shell: "",
          dir: "",
          autoRestart: false,
          maxRetries: 3,
          retrySeconds: 5,
          saveLogs: false,
          environment: { files: [], variables: [] },
        },
      ],
    });
  }
  return (
    <fieldset
      className="min-w-0 space-y-4 my-4"
      disabled={disabled}
      onFocus={(e) => {
        if (
          e.target instanceof HTMLInputElement &&
          e.target.type === "password"
        )
          book.beginSecret();
      }}
      onBlur={(e) => {
        if (e.target instanceof HTMLInputElement) void book.flush();
      }}
      autoCapitalize="off"
      spellCheck={false}
    >
      <EnvironmentFields
        env={draft.environment}
        edit={(environment) => book.edit({ ...draft, environment })}
        base="工作区根目录"
      />
      <div className="flex gap-2 items-center border-t pt-5">
        <h2 className="font-medium">服务</h2>
        {book.active && (
          <span className="text-muted text-xs">设置修改下次启动生效</span>
        )}
        <button className="button ml-auto" onClick={add}>
          <Plus size={14} />
          添加服务
        </button>
      </div>
      {draft.services.map((service, index) => (
        <ServiceFields
          key={service.key}
          {...{ book, service, index, open, disabled }}
        />
      ))}
      <GroupSettings {...{ book, draft, disabled, locate }} />
      {(book.error || book.dirty || book.saving) && (
        <div className="sticky bottom-2 border rounded-lg shadow-sm bg-panel px-3 py-2 flex items-center gap-2 flex-wrap">
          {book.error ? (
            <span role="alert" className="text-danger flex-1 break-all">
              {book.error}
            </span>
          ) : (
            <span className="text-muted mr-auto">
              {book.saving ? "正在保存服务…" : "服务配置待保存"}
            </span>
          )}
          {book.error && (
            <button
              className="button"
              disabled={book.saving}
              onClick={book.flush}
            >
              重试保存
            </button>
          )}
          <button
            className="button"
            disabled={book.saving}
            onClick={() => book.reset()}
          >
            放弃服务及环境修改
          </button>
        </div>
      )}
    </fieldset>
  );
}
