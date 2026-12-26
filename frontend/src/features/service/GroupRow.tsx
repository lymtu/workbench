import { Layers, Play, Square } from "lucide-react";
import type { WorkspaceServices } from "./useServices";
import type { GroupDraft } from "./configuration";
import { isActive } from "./runtime";

export function GroupRow({
  book,
  group,
  disabled,
  selected,
  open,
}: {
  book: WorkspaceServices;
  group: GroupDraft;
  disabled: boolean;
  selected: boolean;
  open: (pin?: boolean) => void;
}) {
  const { serviceIds, id, name } = group;
  const states = serviceIds.map((member) => book.snapshot?.states.get(member));
  const running = states.filter((state) => state?.status === "running").length;
  const failed = serviceIds.some(
    (member, i) => book.failures.has(member) || states[i]?.error,
  );
  const count = running + "/" + serviceIds.length;
  const busy = disabled || !book.snapshot || book.pendingGroups.has(id);
  return (
    <div>
      <div className="flex items-center gap-0.5">
        <button
          className="row min-w-0"
          aria-current={selected}
          aria-label={"服务组 " + name}
          title={name + " · " + count + " 运行中"}
          disabled={disabled}
          onClick={() => open()}
          onDoubleClick={() => open(true)}
        >
          <Layers
            size={14}
            className={
              failed ? "text-danger" : running ? "text-success" : "text-muted"
            }
          />
          <span className="truncate">{name}</span>
          <span className="text-xs text-muted ml-auto tabular-nums">
            {count}
          </span>
        </button>
        {(!serviceIds.length || running < serviceIds.length) && (
          <button
            className="icon size-6"
            disabled={busy || !serviceIds.length}
            aria-label={"启动服务组 " + name}
            title={serviceIds.length ? "启动服务组 " + name : "请先添加成员"}
            onClick={() => book.runGroup(id, "StartGroup")}
          >
            <Play size={13} className="text-success" />
          </button>
        )}
        {states.some(isActive) && (
          <button
            className="icon size-6"
            disabled={busy}
            aria-label={"停止服务组 " + name}
            title={"停止服务组 " + name}
            onClick={() => book.runGroup(id, "StopGroup")}
          >
            <Square size={13} className="text-danger" />
          </button>
        )}
      </div>
      {book.groupErrors.has(id) && (
        <p
          role="alert"
          className="text-xs text-danger break-all select-text py-1"
        >
          {book.groupErrors.get(id)}
        </p>
      )}
    </div>
  );
}
