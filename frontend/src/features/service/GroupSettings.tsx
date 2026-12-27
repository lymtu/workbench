import { ArrowUpRight, Minus, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select";
import { EditConfiguration, DeleteConfiguration } from "./ConfigurationActions";
import type { Draft, GroupDraft } from "./configuration";
import { statusText } from "./runtime";
import type { WorkspaceServices } from "./useServices";

type Props = {
  book: WorkspaceServices;
  saved: Draft;
  disabled: boolean;
};

function EditGroup({
  book,
  saved,
  disabled,
  group,
}: Props & { group?: GroupDraft }) {
  return (
    <EditConfiguration<GroupDraft>
      book={book}
      disabled={disabled}
      title={group ? "编辑服务组" : "添加服务组"}
      adding={!group}
      subject={group?.name}
      initial={group ?? { id: "", name: "", serviceIds: [] }}
      apply={(next) => ({
        ...saved,
        groups: group
          ? saved.groups.map((g) => (g.id === group.id ? next : g))
          : [...saved.groups, next],
      })}
    >
      {(value, edit) => {
        const ids = value.serviceIds;
        const available = saved.services.filter(
          (service) => !ids.includes(service.id),
        );
        return (
          <>
            <label className="block">
              服务组名称
              <Input
                className="mt-1"
                value={value.name}
                placeholder="例如 本地开发"
                onChange={(e) => edit({ ...value, name: e.target.value })}
              />
            </label>
            <div className="space-y-2">
              <h3>成员</h3>
              {ids.map((member) => {
                const command = saved.services.find(
                  (s) => s.id === member,
                )?.command;
                return (
                  <div key={member} className="flex gap-2 items-center">
                    <code className="break-all mr-auto">{command}</code>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="移除成员"
                      aria-label={"移除成员 " + command}
                      onClick={() =>
                        edit({
                          ...value,
                          serviceIds: ids.filter((id) => id !== member),
                        })
                      }
                    >
                      <Minus />
                    </Button>
                  </div>
                );
              })}
              <SelectField
                aria-label="添加成员"
                value=""
                disabled={!available.length}
                placeholder={
                  available.length
                    ? "添加成员…"
                    : ids.length
                      ? "已添加全部已保存服务"
                      : "请先添加并保存服务"
                }
                options={available.map((s) => ({
                  value: s.id,
                  label: s.command,
                }))}
                onValueChange={(id) =>
                  edit({ ...value, serviceIds: [...ids, id] })
                }
              />
              <p className="text-xs text-muted">调整成员不会启动或停止服务</p>
            </div>
          </>
        );
      }}
    </EditConfiguration>
  );
}

export function GroupSettings({
  locate,
  ...props
}: Props & { locate: (id: string) => void }) {
  const { book, saved, disabled } = props;
  return (
    <section className="border-t pt-4">
      <div className="flex items-center gap-2 mb-2">
        <Layers size={15} className="text-muted" />
        <h2 className="font-medium mr-auto">服务组</h2>
        <EditGroup {...props} />
      </div>
      {!saved.groups.length && <p className="text-muted">暂无服务组</p>}
      <div className="divide-y">
        {saved.groups.map((group) => (
          <section
            key={group.id}
            data-config={"group:" + group.id}
            className="scroll-mt-4 py-3"
          >
            <div className="flex items-center gap-1">
              <h3 className="mr-auto font-medium break-all">{group.name}</h3>
              <EditGroup {...props} group={group} />
              <DeleteConfiguration
                title="删除服务组"
                disabled={disabled}
                book={book}
                remove={() => ({
                  ...saved,
                  groups: saved.groups.filter((item) => item.id !== group.id),
                })}
              >
                删除「{group.name}」会解除成员引用，保留服务配置和运行状态。
              </DeleteConfiguration>
            </div>
            {!group.serviceIds.length && (
              <p className="text-xs text-muted">暂无成员</p>
            )}
            {group.serviceIds.map((member) => {
              const service = saved.services.find((s) => s.id === member);
              if (!service) return null;
              const state = book.snapshot?.states.get(member);
              const error = book.failures.get(member) || state?.error;
              return (
                <div key={member}>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="link"
                      size="sm"
                      disabled={disabled}
                      className="min-w-0 px-0 text-ink"
                      aria-label={"定位服务 " + service.command}
                      onClick={() => locate(member)}
                    >
                      <span className="font-mono truncate">
                        {service.command}
                      </span>
                      <ArrowUpRight className="text-muted" />
                    </Button>
                    <span className="text-muted text-xs shrink-0">
                      {statusText(state)}
                    </span>
                  </div>
                  {error && (
                    <p className="text-danger text-xs break-all select-text">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </section>
  );
}
