import { lazy, Suspense, useEffect, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";
import { validateSession } from "../terminal/session";
import { terminalKey, type TerminalState } from "./useTerminals";
import type { TerminalTarget } from "./layout";

export const Screen = lazy(() =>
  import("../terminal/TerminalScreen").then((module) => ({
    default: module.TerminalScreen,
  })),
);

export function TerminalPanel({
  id,
  target,
  active,
  disabled,
  state,
  prepare,
  update,
}: {
  id: string;
  target: TerminalTarget;
  active: boolean;
  disabled: boolean;
  state?: TerminalState;
  prepare: (id: string, action: () => void) => void;
  update: (key: string, state?: TerminalState) => void;
}) {
  const [attempt, retry] = useState(0);
  const [shown, setShown] = useState(active);
  useEffect(() => {
    if (active) setShown(true);
  }, [active]);
  useEffect(() => {
    let canceled = false;
    WorkspaceService.OpenTerminal(id, target)
      .then(validateSession)
      .then((session) => {
        if (!canceled) update(terminalKey(id, target), { session });
      })
      .catch((err) => {
        if (!canceled) update(terminalKey(id, target), { error: String(err) });
      });
    return () => {
      canceled = true;
      update(terminalKey(id, target));
    };
  }, [id, target, update, attempt]);
  return (
    <Tabs.Content
      forceMount
      value={active ? target : terminalKey(id, target)}
      hidden={!active}
      className="flex flex-col min-h-0 flex-1 focus:outline-none"
    >
      {!state ? (
        <span className="m-auto text-muted">正在启动终端…</span>
      ) : "error" in state ? (
        <div className="m-auto text-center p-6">
          <p role="alert" className="text-danger mb-4 break-all">
            启动终端失败 · {state.error}
          </p>
          <button
            className="button"
            disabled={disabled}
            onClick={() => {
              prepare(id, () => retry((n) => n + 1));
            }}
          >
            重试启动
          </button>
        </div>
      ) : (
        (active || shown) && (
          <Suspense
            fallback={<span className="m-auto text-muted">正在加载终端…</span>}
          >
            <Screen runId={state.session.runId} active={active && !disabled} />
          </Suspense>
        )
      )}
    </Tabs.Content>
  );
}
