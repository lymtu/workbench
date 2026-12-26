import { useCallback, useEffect, useState } from "react";
import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import type {
  Commit,
  History,
  File,
  Patch,
} from "../../../bindings/workbench/internal/vcs";
import type { VCSTools } from "../../../bindings/workbench/internal/workspace";
import { Events } from "../../runtime";

export function useActivity() {
  const [activity, setActivity] = useState({ active: false, epoch: 0 });
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let version = 0;
    async function check() {
      const n = ++version;
      try {
        const value = await api.VCSActivity();
        if (n !== version) return;
        if (
          !value ||
          typeof value.active !== "boolean" ||
          !Number.isSafeInteger(value.epoch) ||
          value.epoch < 0
        )
          throw new Error("窗口活动状态无效");
        // 快速切换时可能收不到中间的失焦状态，以桌面端记录的聚焦代次刷新。
        setActivity(value);
        setError("");
      } catch (err) {
        if (n === version) {
          setActivity((prev) => ({ ...prev, active: false }));
          setError(String(err));
        }
      }
    }
    const stop = Events.On("desktop:activity", check);
    void check();
    return () => {
      version++;
      stop();
    };
  }, [attempt]);
  return { ...activity, error, retry: () => setAttempt((n) => n + 1) };
}

function tools(data: VCSTools) {
  if (
    !data ||
    typeof data.git !== "boolean" ||
    typeof data.jj !== "boolean" ||
    !(
      (data.selected === "git" && data.git) ||
      (data.selected === "jj" && data.jj) ||
      (!data.git && !data.jj && data.selected === "")
    )
  )
    throw new Error("版本工具数据无效");
  return data;
}
function validCommit(commit: Commit) {
  return (
    commit &&
    !!commit.id &&
    [
      commit.id,
      commit.changeID,
      commit.author,
      commit.refs,
      commit.title,
      commit.time,
    ].every((v) => typeof v === "string") &&
    typeof commit.working === "boolean" &&
    (commit.parents === null ||
      (Array.isArray(commit.parents) &&
        commit.parents.every((p) => typeof p === "string")))
  );
}
function history(data: History) {
  const rows = data?.rows;
  if (
    !Array.isArray(rows) ||
    typeof data.truncated !== "boolean" ||
    !rows.every(
      (row) =>
        row &&
        typeof row.graph === "string" &&
        (row.commit === null || validCommit(row.commit)),
    )
  )
    throw new Error("版本历史数据无效");
  return { rows, truncated: data.truncated };
}
function files(data: File[] | null) {
  if (
    !Array.isArray(data) ||
    !data.every(
      (f) =>
        f &&
        !!f.path &&
        [f.path, f.oldPath, f.status, f.stage].every(
          (v) => typeof v === "string",
        ),
    )
  )
    throw new Error("变更文件数据无效");
  return data;
}
function patch(data: Patch) {
  if (!data || typeof data.text !== "string" || typeof data.reason !== "string")
    throw new Error("差异数据无效");
  return data;
}

// 每个请求只归当前选择所有。同步隐藏旧结果，即使取消后仍有回包也不再接收。
function useRead<T, R>(
  active: boolean,
  load: () => (Promise<T> & { cancel?: () => void }) | undefined,
  validate: (data: T) => R,
) {
  const [result, setResult] = useState<{
    load: typeof load;
    value?: R;
    error?: string;
  }>();
  useEffect(() => {
    if (!active) return;
    let stale = false;
    setResult(undefined);
    const request = load();
    if (!request) return;
    request
      .then((value) => {
        if (!stale) setResult({ load, value: validate(value) });
      })
      .catch((error) => {
        if (!stale) setResult({ load, error: String(error) });
      });
    return () => {
      stale = true;
      request.cancel?.();
    };
  }, [active, load, validate]);
  return result?.load === load ? result : undefined;
}

export function useRepository(
  id: string,
  active: boolean,
  all: boolean,
  epoch: number,
) {
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const detection = useRead(
    active && !saving,
    useCallback(() => api.VCSTools(id), [id, revision, epoch]),
    tools,
  );
  const available = detection?.value;
  const tool = available?.selected ?? "";
  const log = useRead(
    active && !saving && !!tool,
    useCallback(
      () => api.VCSHistory(id, tool, all),
      [id, tool, all, available],
    ),
    history,
  );
  async function choose(next: string) {
    if (
      saving ||
      next === tool ||
      !(next === "jj" || next === "git") ||
      !available?.[next]
    )
      return;
    setSaving(true);
    setSaveError("");
    try {
      await api.SetVCSTool(id, next);
    } catch (err) {
      setSaveError("保存版本工具失败 · " + String(err));
    } finally {
      setSaving(false);
      setRevision((n) => n + 1);
    }
  }
  return {
    available,
    tool,
    choose,
    saving,
    saveError,
    log: log?.value,
    error: detection?.error || log?.error,
    refresh() {
      setSaveError("");
      setRevision((n) => n + 1);
    },
  };
}

export function useFiles(
  id: string,
  tool: string,
  commit: Commit | undefined,
  active: boolean,
) {
  return useRead(
    active && !!commit,
    useCallback(
      () => commit && api.VCSFiles(id, tool, commit.id),
      [id, tool, commit],
    ),
    files,
  );
}
export function usePatch(
  id: string,
  tool: string,
  commit: string,
  file: File | undefined,
  active: boolean,
) {
  return useRead(
    active && !!file,
    useCallback(
      () => file && api.VCSPatch(id, tool, commit, file),
      [id, tool, commit, file],
    ),
    patch,
  );
}
