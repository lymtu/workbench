import { validate } from "uuid";
import type {
  Snapshot,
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
