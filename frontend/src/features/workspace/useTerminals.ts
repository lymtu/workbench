import { useState, useCallback } from "react";
import { v4 as uuid } from "uuid";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";
import type { Session } from "../terminal/session";
import type { ServiceTarget, TerminalTarget } from "./layout";
import type { Editors } from "./useExitFlush";
import type { useWorkspaces } from "./useWorkspaces";

export type TerminalState = { session: Session } | { error: string };

export function terminalKey(
  id: string,
  target: TerminalTarget | ServiceTarget,
) {
  return id + ":" + target;
}

export function useTerminals(
  {
    current,
    change,
    dispatch,
  }: Pick<ReturnType<typeof useWorkspaces>, "current" | "change" | "dispatch">,
  editors: Editors,
  locked: boolean,
) {
  const [terminals, setTerminals] = useState(
    () => new Map<string, TerminalState>(),
  );
  const update = useCallback((key: string, state?: TerminalState) => {
    setTerminals((previous) => {
      const next = new Map(previous);
      if (state) next.set(key, state);
      else next.delete(key);
      return next;
    });
  }, []);
  function prepare(id: string, action: () => void) {
    if (locked) return;
    void change(async () => {
      const editor = editors.get(id);
      if (
        !(await editors.get("app")?.flush()) ||
        (editor && !(await editor.flush()))
      )
        throw new Error("请先保存工作区配置，再启动终端");
      action();
    });
  }
  function addTerminal() {
    if (!current || locked) return;
    const id = current.id;
    prepare(id, () => {
      dispatch({
        type: "terminal",
        id,
        target: `terminal:${uuid()}`,
      });
    });
  }
  function closeTerminal(target: TerminalTarget) {
    if (!current || locked) return;
    const id = current.id;
    const state = terminals.get(terminalKey(id, target));
    if (!state) return;
    void change(async () => {
      if (
        "session" in state &&
        (await WorkspaceService.CloseTerminal(
          id,
          target,
          state.session.runId,
        )) !== true
      )
        return;
      dispatch({ type: "close", id, target });
    });
  }
  return { terminals, update, prepare, addTerminal, closeTerminal };
}
