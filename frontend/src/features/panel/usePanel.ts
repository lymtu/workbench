import { readGroups } from "../service/configuration";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { validate } from "uuid";
import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import { Events } from "../../runtime";
import { ServiceRuntime, watchServices } from "../service/ServiceRuntime";

type Snapshot = Awaited<ReturnType<typeof api.TraySnapshot>>;
function readSummary(snapshot: Snapshot) {
  if (
    !snapshot ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 0 ||
    (snapshot.workspaces !== null && !Array.isArray(snapshot.workspaces))
  )
    throw new Error("工作区简览数据无效");
  const ids = new Set<string>();
  return (snapshot.workspaces ?? []).map((item) => {
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id ||
      ids.has(item.id) ||
      typeof item.name !== "string" ||
      !item.name ||
      typeof item.available !== "boolean" ||
      (item.services !== null && !Array.isArray(item.services)) ||
      (item.groups !== null && !Array.isArray(item.groups))
    )
      throw new Error("工作区简览条目无效");
    ids.add(item.id);
    const services = item.services ?? [];
    const members = new Set<string>();
    for (const s of services) {
      if (
        !s ||
        !validate(s.id) ||
        members.has(s.id) ||
        typeof s.command !== "string" ||
        !s.command.trim()
      )
        throw new Error("服务简览数据无效");
      members.add(s.id);
    }
    const groups = readGroups(item.groups, members);
    return { ...item, services, groups };
  });
}
export type PanelItem = ReturnType<typeof readSummary>[number] & {
  book: ServiceRuntime;
};

export function usePanel() {
  const [items, setItems] = useState<PanelItem[]>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [, notify] = useReducer((n) => n + 1, 0);
  const reload = useRef<() => void>(() => {});
  const refresh = useCallback(() => reload.current(), []);
  useEffect(() => {
    const books = new Map<string, ServiceRuntime>();
    let current = -1,
      reading = false,
      queued = false,
      disposed = false;
    async function load() {
      if (reading) {
        queued = true;
        return;
      }
      reading = true;
      setLoading(true);
      do {
        queued = false;
        try {
          const snapshot = await api.TraySnapshot();
          if (disposed) return;
          const rows = readSummary(snapshot);
          if (snapshot.version < current) continue;
          current = snapshot.version;
          for (const [id, book] of books)
            if (!rows.some((row) => row.id === id)) {
              book.dispose();
              books.delete(id);
            }
          const next = rows.map((row) => {
            const book =
              books.get(row.id) ?? new ServiceRuntime(row.id, notify);
            books.set(row.id, book);
            book.saved = row;
            void book.refresh();
            return { ...row, book };
          });
          setItems(next);
          setError("");
        } catch (err) {
          if (!disposed) setError("读取简览失败 · " + String(err));
        }
      } while (queued && !disposed);
      reading = false;
      if (!disposed) setLoading(false);
    }
    const stop = watchServices(books);
    const changed = Events.On("workspace:changed", load);
    const shown = Events.On("tray:show", load);
    window.addEventListener("focus", load);
    reload.current = load;
    void load();
    return () => {
      disposed = true;
      stop();
      changed();
      shown();
      window.removeEventListener("focus", load);
      for (const book of books.values()) book.dispose();
    };
  }, []);
  return { items, error, refresh, loading };
}
