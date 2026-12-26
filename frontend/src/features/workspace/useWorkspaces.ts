import { useCallback, useEffect, useRef, useState } from "react";
import {
  WorkspaceService,
  type Workspace,
} from "../../../bindings/workbench/internal/desktop";

import { useLayout, validateLayout, type Target } from "./layout";

function validate(item: Workspace) {
  if (
    !item ||
    typeof item.id !== "string" ||
    !item.id ||
    typeof item.name !== "string" ||
    !item.name ||
    typeof item.path !== "string" ||
    !item.path ||
    typeof item.available !== "boolean"
  ) {
    throw new Error("工作区数据无效");
  }
  return item;
}

export function useWorkspaces() {
  const [items, setItems] = useState<Workspace[]>();
  const navigation = useLayout();
  const { layout, dispatch, restored } = navigation;
  const [jump, setJump] = useState<{ id: string; ticket: symbol }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current =
    items?.find((item) => item.id === layout.selected) ?? items?.[0];
  const writing = useRef(false);
  const version = useRef(0);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    const request = ++version.current;
    try {
      const [results, initial] = await Promise.all([
        WorkspaceService.List(),
        restored.current
          ? undefined
          : WorkspaceService.Layout().then(validateLayout),
      ]);
      if (request !== version.current) return;
      if (results !== null && !Array.isArray(results))
        throw new Error("工作区列表无效");
      const list = (results ?? []).map(validate);
      if (initial) {
        restored.current = initial;
        dispatch({ type: "restore", layout: initial });
      }
      setItems(list);
      setError("");
    } catch (err) {
      if (request === version.current)
        setError("读取工作区失败 · " + String(err));
    }
  }, [dispatch, restored]);

  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      version.current++;
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  // Directory pickers return focus before their promise settles. Ignore that
  // refresh and any earlier list read while applying the committed change.
  async function change(action: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    version.current++;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
      writing.current = false;
    }
  }

  function choose(target?: Workspace) {
    return change(async () => {
      const item = target
        ? await WorkspaceService.Relocate(target.id)
        : await WorkspaceService.Add();
      if (item === null) return;
      validate(item);
      setItems((previous) => {
        const list = previous ?? [];
        return list.some((w) => w.id === item.id)
          ? list.map((w) => (w.id === item.id ? item : w))
          : [...list, item];
      });
      dispatch({ type: "open", id: item.id, target: "workspace" });
      setJump({ id: item.id, ticket: Symbol() });
    });
  }

  function remove(target: Workspace, runIds: string[]) {
    return change(async () => {
      await WorkspaceService.Remove(target.id, runIds);
      setItems((previous) => previous?.filter((w) => w.id !== target.id));
      dispatch({ type: "remove", id: target.id });
      setJump(undefined);
    });
  }

  return {
    items,
    current,
    error,
    busy,
    refresh,
    change,
    choose,
    remove,
    ...navigation,
    jump,
    open(id: string, target: Target, pin = false) {
      if (writing.current) return;
      dispatch({ type: "open", id, target, pin });
      setJump({ id, ticket: Symbol() });
      setError("");
    },
  };
}
