import { validate } from "uuid";
import type {
  Services,
  Group,
  Service,
  Environment,
  Variable,
} from "../../../bindings/workbench/internal/store";

export type Env = { files: string[]; variables: Variable[] };
export type Definition = Omit<Service, "environment"> & {
  key: string;
  environment: Env;
};
export type GroupDraft = Group & { key: string; serviceIds: string[] };
export type Draft = {
  version: number;
  environment: Env;
  services: Definition[];
  groups: GroupDraft[];
};

function environment(input: Environment): Env {
  if (
    !input ||
    (input.files !== null &&
      (!Array.isArray(input.files) ||
        input.files.some((path) => typeof path !== "string"))) ||
    (input.variables !== null &&
      (!Array.isArray(input.variables) ||
        input.variables.some(
          (v) =>
            !v ||
            typeof v.name !== "string" ||
            typeof v.value !== "string" ||
            typeof v.sensitive !== "boolean" ||
            typeof v.isSet !== "boolean" ||
            (v.sensitive && (v.value !== "" || !v.isSet)),
        )))
  )
    throw new Error("环境变量数据无效");
  return { files: input.files ?? [], variables: input.variables ?? [] };
}

export function readConfiguration(input: Services): Draft {
  if (
    !input ||
    !Number.isSafeInteger(input.version) ||
    input.version < 0 ||
    (input.groups !== null && !Array.isArray(input.groups)) ||
    (input.services !== null && !Array.isArray(input.services))
  )
    throw new Error("服务配置数据无效");
  const ids = new Set<string>();
  const services = (input.services ?? []).map((s) => {
    if (
      !s ||
      !validate(s.id) ||
      ids.has(s.id) ||
      typeof s.command !== "string" ||
      !s.command.trim() ||
      typeof s.shell !== "string" ||
      typeof s.dir !== "string" ||
      typeof s.autoRestart !== "boolean" ||
      !Number.isInteger(s.maxRetries) ||
      !Number.isInteger(s.retrySeconds) ||
      typeof s.saveLogs !== "boolean"
    )
      throw new Error("服务数据无效");
    ids.add(s.id);
    return { ...s, key: s.id, environment: environment(s.environment) };
  });
  const groups = readGroups(input.groups, ids).map((group) => ({
    ...group,
    key: group.id,
  }));
  return {
    groups,
    version: input.version,
    environment: environment(input.environment),
    services,
  };
}

function envError(env: Env) {
  if (env.files.some((path) => !path.trim())) return "请输入环境变量文件路径";
  const names = new Set<string>();
  for (const v of env.variables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name))
      return "变量名只能包含字母、数字和下划线，不能以数字开头";
    if (names.has(v.name)) return "变量名重复 · " + v.name;
    names.add(v.name);
    if (v.sensitive && !v.isSet && !v.value) return "请填写敏感值 · " + v.name;
  }
}
export function draftError(draft: Draft) {
  const err = envError(draft.environment);
  if (err) return "工作区 · " + err;
  for (const [index, s] of draft.services.entries()) {
    const prefix = "服务 " + (index + 1) + " · ";
    if (!s.command.trim()) return prefix + "请输入启动命令";
    if (s.shell && !s.shell.startsWith("/"))
      return prefix + "请输入 Shell 的绝对路径";
    if (
      s.autoRestart &&
      (!Number.isInteger(s.maxRetries) ||
        s.maxRetries < 1 ||
        s.maxRetries > 100 ||
        !Number.isInteger(s.retrySeconds) ||
        s.retrySeconds < 1 ||
        s.retrySeconds > 86400)
    )
      return prefix + "重试次数应为 1–100，间隔应为 1–86400 秒，请填写整数";
    const error = envError(s.environment);
    if (error) return prefix + error;
  }
  if (draft.groups.some((group) => !group.name.trim()))
    return "请输入服务组名称";
  return "";
}

function reconcileEnv(current: Env, sent: Env, saved: Env): Env {
  if (current === sent) return saved;
  return {
    ...current,
    variables: current.variables.map((v) => {
      if (!v.sensitive) return v;
      const index = sent.variables.indexOf(v);
      return index >= 0 ? saved.variables[index] : v;
    }),
  };
}

// 保存期间输入框仍可编辑。只接收新版本、分配的 ID 和未再修改的字段。
export function reconcile(current: Draft, sent: Draft, saved: Draft): Draft {
  if (
    saved.version !== sent.version + 1 ||
    saved.groups.length !== sent.groups.length ||
    sent.groups.some(
      (g, i) =>
        (g.id && g.id !== saved.groups[i].id) ||
        g.serviceIds.length !== saved.groups[i].serviceIds.length ||
        g.serviceIds.some((id, j) => id !== saved.groups[i].serviceIds[j]),
    ) ||
    saved.services.length !== sent.services.length ||
    sent.services.some(
      (s, i) =>
        (s.id && s.id !== saved.services[i].id) ||
        s.saveLogs !== saved.services[i].saveLogs,
    )
  )
    throw new Error("保存结果无效");
  return {
    version: saved.version,
    environment: reconcileEnv(
      current.environment,
      sent.environment,
      saved.environment,
    ),
    groups: current.groups.map((group) => {
      const i = sent.groups.findIndex((prev) => prev.key === group.key);
      if (i < 0) return group;
      const result = saved.groups[i];
      return {
        ...group,
        id: result.id,
        name: group.name === sent.groups[i].name ? result.name : group.name,
      };
    }),
    services: current.services.map((s) => {
      const i = sent.services.findIndex((prev) => prev.key === s.key);
      if (i < 0) return s;
      const prev = sent.services[i],
        result = saved.services[i];
      return {
        ...s,
        id: result.id,
        dir: s.dir === prev.dir ? result.dir : s.dir,
        environment: reconcileEnv(
          s.environment,
          prev.environment,
          result.environment,
        ),
      };
    }),
  };
}

export function readGroups(items: Group[] | null, ids: Set<string>) {
  const groupIds = new Set<string>();
  return (items ?? []).map((group) => {
    if (
      !group ||
      !validate(group.id) ||
      groupIds.has(group.id) ||
      typeof group.name !== "string" ||
      !group.name.trim() ||
      (group.serviceIds !== null &&
        (!Array.isArray(group.serviceIds) ||
          new Set(group.serviceIds).size !== group.serviceIds.length ||
          group.serviceIds.some((id) => !ids.has(id))))
    )
      throw new Error("服务组数据无效");
    groupIds.add(group.id);
    return { ...group, serviceIds: group.serviceIds ?? [] };
  });
}
