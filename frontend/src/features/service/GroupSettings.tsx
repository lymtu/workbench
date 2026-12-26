import { ArrowUpRight, Minus, Plus, Trash2 } from "lucide-react";
import { v4 as uuid } from "uuid";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogAction,
} from "../../components/ui/alert-dialog";
import type { Draft, GroupDraft } from "./configuration";
import { statusText } from "./runtime";
import type { WorkspaceServices } from "./useServices";

export function GroupSettings({
  book,
  draft,
  disabled,
  locate,
}: {
  book: WorkspaceServices;
  draft: Draft;
  disabled: boolean;
  locate: (id: string) => void;
}) {
  const { groups, services } = draft;
  function edit(next: GroupDraft[]) {
    book.edit({ ...draft, groups: next });
  }
  return (
    <>
      <div className="flex items-center border-t pt-5">
        <h2 className="font-medium">服务组</h2>
        <button
          className="button ml-auto"
          onClick={() =>
            edit([...groups, { id: "", key: uuid(), name: "", serviceIds: [] }])
          }
        >
          <Plus size={14} />
          添加服务组
        </button>
      </div>
      {groups.map((group) => {
        const { serviceIds, id, key } = group;
        const available = services.filter(
          (s) => s.id && !serviceIds.includes(s.id),
        );
        function change(
          fields: Partial<Pick<GroupDraft, "name" | "serviceIds">>,
        ) {
          edit(
            groups.map((item) =>
              item === group ? { ...group, ...fields } : item,
            ),
          );
        }
        return (
          <section
            key={key}
            data-config={"group:" + id}
            className="scroll-mt-6 rounded-lg border p-4 space-y-3"
          >
            <div className="flex gap-2 items-center">
              <label htmlFor={"group-" + key} className="font-medium mr-auto">
                服务组名称
              </label>
              <AlertDialog>
                <AlertDialogTrigger
                  className="icon size-7"
                  aria-label="删除服务组"
                  title="删除服务组"
                >
                  <Trash2 size={15} />
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle className="font-semibold text-base">
                    删除服务组？
                  </AlertDialogTitle>
                  <AlertDialogDescription className="my-4 text-muted break-all">
                    删除「{group.name || "未命名服务组"}
                    」会解除成员引用，保留服务配置和运行状态。
                  </AlertDialogDescription>
                  <div className="flex justify-end gap-2">
                    <AlertDialogCancel className="button">
                      取消
                    </AlertDialogCancel>
                    <AlertDialogAction
                      className="button destructive"
                      disabled={disabled}
                      onClick={() =>
                        edit(groups.filter((item) => item !== group))
                      }
                    >
                      确认删除
                    </AlertDialogAction>
                  </div>
                </AlertDialogContent>
              </AlertDialog>
            </div>
            <input
              autoFocus={!id}
              id={"group-" + key}
              className="field"
              placeholder="例如 本地开发"
              value={group.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            {serviceIds.map((member) => {
              const service = services.find((s) => s.id === member);
              if (!service) return null;
              const state = book.snapshot?.states.get(member);
              const error = book.failures.get(member) || state?.error;
              return (
                <div key={member} className="border-t pt-2">
                  <div className="flex items-center gap-2">
                    <button
                      className="row min-w-0"
                      aria-label={"定位服务 " + service.command}
                      onClick={() => locate(member)}
                    >
                      <span className="font-mono truncate">
                        {service.command}
                      </span>
                      <ArrowUpRight size={13} />
                    </button>
                    <span className="text-muted text-xs shrink-0">
                      {statusText(state)}
                    </span>
                    <button
                      className="icon size-7"
                      title="移除成员"
                      aria-label={"移除成员 " + service.command}
                      onClick={() =>
                        change({
                          serviceIds: serviceIds.filter((v) => v !== member),
                        })
                      }
                    >
                      <Minus size={14} />
                    </button>
                  </div>
                  {error && (
                    <p className="text-danger text-xs break-all select-text">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
            <select
              className="field"
              aria-label="添加成员"
              value=""
              disabled={!available.length}
              onChange={(e) => {
                const value = e.target.value;
                if (available.some((s) => s.id === value))
                  change({ serviceIds: [...serviceIds, value] });
              }}
            >
              <option value="" disabled>
                {available.length
                  ? "添加成员…"
                  : serviceIds.length
                    ? "已添加全部已保存服务"
                    : "请先添加并保存服务"}
              </option>
              {available.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.command}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted">调整成员不会启动或停止服务</p>
          </section>
        );
      })}
    </>
  );
}
