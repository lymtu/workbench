import { useId, useState } from "react";
import {
  ChevronDown,
  FolderOpen,
  Braces,
  Terminal,
  SquareTerminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { PathField } from "../workspace/PathField";
import { ServiceLog } from "./ServiceLog";
import { GroupSettings } from "./GroupSettings";
import { EditConfiguration, DeleteConfiguration } from "./ConfigurationActions";
import type { Definition, Draft } from "./configuration";
import type { WorkspaceServices } from "./useServices";
import { ServiceControls, ServiceMessage } from "./ServiceControls";
import { EnvironmentFields, EnvironmentSummary } from "./EnvironmentFields";
import { isActive } from "./runtime";

function ServiceFields({
  value: s,
  edit,
}: {
  value: Definition;
  edit: (s: Definition) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const advancedId = useId();
  function change(fields: Partial<Definition>) {
    edit({ ...s, ...fields });
  }
  return (
    <>
      <label className="block">
        启动命令
        <Input
          className="mt-1 font-mono"
          placeholder="例如 pnpm dev"
          value={s.command}
          onChange={(e) => change({ command: e.target.value })}
        />
      </label>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-between bg-panel"
        aria-expanded={expanded}
        aria-controls={advancedId}
        onClick={() => setExpanded(!expanded)}
      >
        高级配置
        <ChevronDown className={expanded ? "rotate-180" : ""} />
      </Button>
      <div hidden={!expanded} id={advancedId} className="space-y-4">
        <div className="space-y-1">
          <p>工作目录</p>
          <PathField
            directory
            label="工作目录"
            placeholder="工作区根目录"
            value={s.dir}
            onChange={(dir) => change({ dir })}
          />
        </div>
        <div className="space-y-1">
          <p>服务 Shell</p>
          <PathField
            label="服务 Shell"
            placeholder="继承工作区 Shell"
            value={s.shell}
            onChange={(shell) => change({ shell })}
          />
        </div>
        <EnvironmentFields
          env={s.environment}
          edit={(environment) => change({ environment })}
          base="服务工作目录"
        />
        <div className="border-t pt-3 flex gap-3 flex-wrap items-center">
          <label className="inline-flex gap-2 items-center">
            <Checkbox
              checked={s.autoRestart}
              onCheckedChange={(checked) =>
                change({
                  autoRestart: checked === true,
                  maxRetries: s.maxRetries || 3,
                  retrySeconds: s.retrySeconds || 5,
                })
              }
            />
            意外退出后自动重启
          </label>
          {s.autoRestart && (
            <>
              <label className="flex gap-1 items-center">
                最多重试
                <Input
                  className="w-17"
                  type="number"
                  min={1}
                  max={100}
                  value={s.maxRetries || ""}
                  onChange={(e) =>
                    change({ maxRetries: Number(e.target.value) })
                  }
                />
                次
              </label>
              <label className="flex gap-1 items-center">
                间隔
                <Input
                  className="w-22"
                  type="number"
                  min={1}
                  max={86400}
                  value={s.retrySeconds || ""}
                  onChange={(e) =>
                    change({ retrySeconds: Number(e.target.value) })
                  }
                />
                秒
              </label>
            </>
          )}
        </div>
        <div className="border-t pt-3 space-y-2">
          <label className="inline-flex items-center gap-2">
            <Checkbox
              checked={s.saveLogs}
              onCheckedChange={(checked) =>
                change({ saveLogs: checked === true })
              }
              aria-describedby="logs-hint"
            />
            保存服务日志
          </label>
          <p className="text-xs text-muted" id="logs-hint">
            下次启动生效。程序输出和终端回显可能包含密码、密钥等敏感信息，开启后会以明文保存到本机。关闭后已有日志仍按应用设置清理。
          </p>
        </div>
      </div>
    </>
  );
}

function EditService({
  book,
  saved,
  disabled,
  service,
}: {
  book: WorkspaceServices;
  saved: Draft;
  disabled: boolean;
  service?: Definition;
}) {
  return (
    <EditConfiguration<Definition>
      book={book}
      disabled={disabled}
      title={service ? "编辑服务" : "添加服务"}
      subject={service?.command}
      adding={!service}
      initial={
        service ?? {
          id: "",
          command: "",
          shell: "",
          dir: "",
          autoRestart: false,
          maxRetries: 3,
          retrySeconds: 5,
          saveLogs: false,
          environment: { files: [], variables: [] },
        }
      }
      apply={(next) => ({
        ...saved,
        services: service
          ? saved.services.map((s) => (s.id === service.id ? next : s))
          : [...saved.services, next],
      })}
    >
      {(value, edit) => <ServiceFields value={value} edit={edit} />}
    </EditConfiguration>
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
  const { saved } = book;
  if (!saved)
    return book.error ? (
      <div role="alert" className="text-danger">
        {book.error}{" "}
        <Button variant="outline" size="sm" onClick={() => book.load()}>
          重试加载
        </Button>
      </div>
    ) : (
      <p>正在加载服务…</p>
    );
  return (
    <div className="space-y-5">
      <section className="border-t pt-4">
        <div className="flex gap-2 items-center mb-2">
          <Braces size={15} className="text-muted" />
          <h2 className="mr-auto font-medium">环境变量</h2>
          <EditConfiguration
            book={book}
            title="编辑工作区环境变量"
            disabled={disabled}
            initial={saved.environment}
            apply={(environment) => ({ ...saved, environment })}
          >
            {(env, edit) => (
              <EnvironmentFields env={env} edit={edit} base="工作区根目录" />
            )}
          </EditConfiguration>
        </div>
        <EnvironmentSummary env={saved.environment} />
      </section>
      <section className="border-t pt-4">
        <div className="flex gap-2 items-center mb-2">
          <SquareTerminal size={15} className="text-muted" />
          <h2 className="font-medium mr-auto">服务</h2>
          {book.active && (
            <span className="text-muted text-xs">设置修改下次启动生效</span>
          )}
          <EditService {...{ book, saved, disabled }} />
        </div>
        {!saved.services.length && <p className="text-muted">暂无服务</p>}
        <div className="divide-y">
          {saved.services.map((s) => {
            const state = book.snapshot?.states.get(s.id);
            return (
              <section
                key={s.id}
                data-config={"config:" + s.id}
                className="scroll-mt-4 py-3 space-y-2"
              >
                <div className="flex items-center gap-1">
                  <h3 className="mr-auto font-medium font-mono break-all select-text whitespace-pre-wrap">
                    {s.command}
                  </h3>
                  <EditService {...{ book, saved, disabled }} service={s} />
                  <DeleteConfiguration
                    title="删除服务"
                    disabled={disabled || book.pending.has(s.id)}
                    book={book}
                    reason={isActive(state) ? "请先停止服务" : undefined}
                    remove={() => ({
                      ...saved,
                      services: saved.services.filter(
                        (item) => item.id !== s.id,
                      ),
                      groups: saved.groups.map((g) => ({
                        ...g,
                        serviceIds: g.serviceIds.filter((id) => id !== s.id),
                      })),
                    })}
                  >
                    将移除服务配置、组内引用、关联的敏感值和工作台保存的服务日志，保留项目文件。
                    <span className="font-mono block mt-2">{s.command}</span>
                  </DeleteConfiguration>
                </div>
                <div className="flex items-center gap-2 flex-wrap text-muted text-xs">
                  <span className="flex gap-1 items-center break-all select-text">
                    <FolderOpen size={13} />
                    {s.dir || "工作区根目录"}
                  </span>
                  <span className="break-all select-text">
                    · {s.shell || "继承工作区 Shell"}
                  </span>
                  {s.autoRestart && (
                    <span>
                      · 每 {s.retrySeconds} 秒重试，最多 {s.maxRetries} 次
                    </span>
                  )}
                  {s.saveLogs && <span>· 保存日志</span>}
                </div>
                {!!(
                  s.environment.files.length || s.environment.variables.length
                ) && <EnvironmentSummary env={s.environment} />}
                <div className="flex gap-2 flex-wrap items-center">
                  <ServiceControls
                    book={book}
                    id={s.id}
                    disabled={disabled || book.saving}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => open(s.id)}
                  >
                    <Terminal />
                    查看终端
                  </Button>
                  <ServiceLog
                    workspace={book.id}
                    id={s.id}
                    disabled={disabled}
                  />
                </div>
                <ServiceMessage book={book} id={s.id} />
              </section>
            );
          })}
        </div>
      </section>
      <GroupSettings {...{ book, saved, disabled, locate }} />
    </div>
  );
}
