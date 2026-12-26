import { validate } from "uuid";
import type {
  Snapshot,
  MemberResult,
  State,
} from "../../../bindings/workbench/internal/service";

const labels = new Map([
  ["stopped", "已停止"],
  ["starting", "启动中"],
  ["running", "运行中"],
  ["stopping", "停止中"],
  ["retrying", "等待重试"],
  ["failed", "启动失败"],
]);

export function statusText(state?: State) {
  if (!state) return "已停止";
  const exit = state.exitCode == null ? "" : " · 退出码 " + state.exitCode;
  const retries = state.retries ? " · 重试 " + state.retries + " 次" : "";
  return labels.get(state.status) + exit + retries;
}

export function isActive(state?: State) {
  return (
    !!state &&
    ["starting", "running", "stopping", "retrying"].includes(state.status)
  );
}

export function readSnapshot(snapshot: Snapshot) {
  if (
    !snapshot ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 0 ||
    (snapshot.states !== null && !Array.isArray(snapshot.states))
  )
    throw new Error("服务状态数据无效");
  const states = new Map<string, State>();
  for (const state of snapshot.states ?? []) {
    if (
      !state ||
      !validate(state.id) ||
      states.has(state.id) ||
      !labels.has(state.status) ||
      typeof state.runId !== "string" ||
      !Number.isSafeInteger(state.runStart) ||
      state.runStart < 0 ||
      typeof state.title !== "string" ||
      typeof state.error !== "string" ||
      !Number.isSafeInteger(state.retries) ||
      (state.exitCode !== null && !Number.isInteger(state.exitCode)) ||
      (state.warnings !== null &&
        (!Array.isArray(state.warnings) ||
          state.warnings.some((w) => typeof w !== "string")))
    )
      throw new Error("服务状态条目无效");
    states.set(state.id, state);
  }
  return { version: snapshot.version, states };
}

export function memberFailures(results: MemberResult[] | null, ids: string[]) {
  const remaining = new Set(ids);
  const failures = new Map<string, string>();
  if (!Array.isArray(results) || results.length !== remaining.size)
    throw new Error("服务组操作结果不完整");
  for (const result of results) {
    if (
      !result ||
      !remaining.delete(result.serviceId) ||
      typeof result.error !== "string"
    )
      throw new Error("服务组操作结果无效");
    if (result.error) failures.set(result.serviceId, result.error);
  }
  return failures;
}
