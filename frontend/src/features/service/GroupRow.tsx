import { Button } from "@/components/ui/button";
import { ServiceLabel } from "./ServiceLabel";
import { Layers, Play, Square } from "lucide-react";
import type { ServiceRuntime } from "./ServiceRuntime";
import type { ServiceSummary } from "./ServiceRuntime";
import { isActive } from "./runtime";

export function GroupRow({
  book,
  group,
  disabled,
  selected,
  open,
}: {
  book: ServiceRuntime;
  group: ServiceSummary["groups"][number];
  disabled: boolean;
  selected: boolean;
  open?: (pin?: boolean) => void;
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
        <ServiceLabel
          className="row min-w-0"
          aria-current={selected}
          aria-label={"服务组 " + name}
          title={name + " · " + count + " 运行中"}
          disabled={disabled}
          open={open}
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
        </ServiceLabel>
        {(!serviceIds.length || running < serviceIds.length) && (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={busy || !serviceIds.length}
            aria-label={"启动服务组 " + name}
            title={serviceIds.length ? "启动服务组 " + name : "请先添加成员"}
            onClick={() => book.runGroup(id, "StartGroup")}
          >
            <Play size={13} className="text-success" />
          </Button>
        )}
        {states.some(isActive) && (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={busy}
            aria-label={"停止服务组 " + name}
            title={"停止服务组 " + name}
            onClick={() => book.runGroup(id, "StopGroup")}
          >
            <Square size={13} className="text-danger" />
          </Button>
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
