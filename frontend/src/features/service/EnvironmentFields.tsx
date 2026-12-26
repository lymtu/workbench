import { KeyRound, Plus, X } from "lucide-react";
import type { Env } from "./configuration";

export function EnvironmentFields({
  env,
  edit,
  base,
}: {
  env: Env;
  edit: (env: Env) => void;
  base: string;
}) {
  const { files, variables } = env;
  function add(sensitive: boolean) {
    edit({
      ...env,
      variables: [
        ...variables,
        { name: "", value: "", sensitive, isSet: false },
      ],
    });
  }
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium mr-auto">环境变量</h3>
        <button
          className="button"
          onClick={() => edit({ ...env, files: [...files, ""] })}
        >
          <Plus size={13} />
          文件
        </button>
        <button className="button" onClick={() => add(false)}>
          <Plus size={13} />
          变量
        </button>
        <button className="button" onClick={() => add(true)}>
          <KeyRound size={13} />
          敏感变量
        </button>
      </div>
      {(files.length > 0 || variables.length > 0) && (
        <p className="text-muted text-xs">
          相对路径基于{base}
          。后面的文件优先，手填变量覆盖文件。普通值以明文保存，敏感值存入钥匙串。
        </p>
      )}
      {files.map((path, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            className="field"
            aria-label={"环境变量文件 " + (index + 1)}
            placeholder=".env.local"
            value={path}
            onChange={(e) =>
              edit({
                ...env,
                files: files.map((p, i) => (i === index ? e.target.value : p)),
              })
            }
          />
          <button
            className="icon size-7"
            aria-label={"移除文件 " + (index + 1)}
            onClick={() =>
              edit({ ...env, files: files.filter((_, i) => i !== index) })
            }
          >
            <X size={14} />
          </button>
        </div>
      ))}
      {variables.map((v, index) => {
        function replace(next: typeof v) {
          edit({
            ...env,
            variables: variables.map((item, i) => (i === index ? next : item)),
          });
        }
        return (
          <div key={index} className="flex gap-2 items-center">
            <input
              className="field flex-1"
              aria-label={"变量名 " + (index + 1)}
              placeholder="NAME"
              value={v.name}
              onChange={(e) =>
                replace({ ...v, name: e.target.value, isSet: false })
              }
            />
            <input
              className="field flex-[1.4]"
              autoComplete="off"
              aria-label={"变量值 " + (index + 1)}
              type={v.sensitive ? "password" : "text"}
              placeholder={
                v.isSet
                  ? "已设置 · 输入替换"
                  : v.sensitive
                    ? "钥匙串"
                    : "明文值"
              }
              value={v.value}
              onChange={(e) => replace({ ...v, value: e.target.value })}
            />
            <label className="flex gap-1 items-center shrink-0">
              <input
                type="checkbox"
                checked={v.sensitive}
                onChange={(e) =>
                  replace({
                    ...v,
                    sensitive: e.target.checked,
                    isSet: false,
                    value: v.sensitive ? "" : v.value,
                  })
                }
              />
              敏感
            </label>
            <button
              className="icon size-7"
              aria-label={"移除变量 " + (index + 1)}
              onClick={() =>
                edit({
                  ...env,
                  variables: variables.filter((_, i) => i !== index),
                })
              }
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </section>
  );
}
