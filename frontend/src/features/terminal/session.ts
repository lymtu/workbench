import type { Terminal as Session } from "../../../bindings/workbench/internal/desktop";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";

export type { Session };
export function validateSession(value: Session) {
  if (
    !value ||
    typeof value.runId !== "string" ||
    !value.runId ||
    typeof value.title !== "string" ||
    !value.title
  )
    throw new Error("终端会话数据无效");
  return value;
}

export async function removalTasks(id: string) {
  const tasks = await WorkspaceService.RemovalTasks(id);
  if (tasks === null) return [];
  if (!Array.isArray(tasks)) throw new Error("工作区任务清单无效");
  return tasks.map(validateSession);
}
