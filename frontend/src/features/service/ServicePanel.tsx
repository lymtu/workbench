import { Suspense, useState, useEffect } from "react";
import { TabsContent } from "@/components/ui/tabs";
import type { ServiceTarget } from "../workspace/layout";
import { Screen } from "../workspace/TerminalPanel";
import { ServiceControls, ServiceMessage } from "./ServiceControls";
import type { WorkspaceServices } from "./useServices";

export function ServicePanel({
  book,
  target,
  active,
  disabled,
}: {
  book: WorkspaceServices;
  target: ServiceTarget;
  active: boolean;
  disabled: boolean;
}) {
  const id = target.slice("service:".length);
  const state = book.snapshot?.states.get(id);
  const [shown, setShown] = useState(active);
  useEffect(() => {
    if (active) setShown(true);
  }, [active]);
  return (
    <TabsContent
      forceMount
      hidden={!active}
      value={active ? target : book.id + ":" + target}
      className="flex flex-col min-h-0 flex-1 focus:outline-none"
    >
      <div className="bg-panel border-b px-4 py-2">
        <div className="flex gap-2 items-center flex-wrap">
          <span className="mr-auto text-xs text-muted">
            关闭标签后服务继续运行
          </span>
          <ServiceControls book={book} id={id} disabled={disabled} />
        </div>
        <ServiceMessage book={book} id={id} />
      </div>
      {state?.runId ? (
        (active || shown) && (
          <Suspense
            fallback={<p className="m-auto text-muted">正在加载终端…</p>}
          >
            <Screen
              key={state.runId}
              runId={state.runId}
              runStart={BigInt(state.runStart)}
              active={active && !disabled}
              service
              readOnly={state.status !== "running"}
              onReconnect={() => void book.refresh()}
            />
          </Suspense>
        )
      ) : (
        <p className="m-auto text-muted">启动后在这里查看输出</p>
      )}
    </TabsContent>
  );
}
