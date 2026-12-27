import { PathField } from "../workspace/PathField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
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
        <Button
          variant="outline"
          size="sm"
          onClick={() => edit({ ...env, files: [...files, ""] })}
        >
          <Plus size={13} />
          文件
        </Button>
        <Button variant="outline" size="sm" onClick={() => add(false)}>
          <Plus size={13} />
          变量
        </Button>
        <Button variant="outline" size="sm" onClick={() => add(true)}>
          <KeyRound size={13} />
          敏感变量
        </Button>
      </div>
      {(files.length > 0 || variables.length > 0) && (
        <p className="text-muted text-xs">
          相对路径基于{base}
          。后面的文件优先，手填变量覆盖文件。普通值以明文保存，敏感值存入钥匙串。
        </p>
      )}
      {files.map((path, index) => (
        <div key={index} className="flex items-center gap-2">
          <PathField
            label={"环境变量文件 " + (index + 1)}
            placeholder=".env.local"
            value={path}
            onChange={(value) =>
              edit({
                ...env,
                files: files.map((p, i) => (i === index ? value : p)),
              })
            }
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={"移除文件 " + (index + 1)}
            onClick={() =>
              edit({ ...env, files: files.filter((_, i) => i !== index) })
            }
          >
            <X size={14} />
          </Button>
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
            <Input
              className="font-mono flex-1"
              aria-label={"变量名 " + (index + 1)}
              placeholder="NAME"
              value={v.name}
              onChange={(e) =>
                replace({ ...v, name: e.target.value, isSet: false })
              }
            />
            <Input
              className="font-mono flex-[1.4]"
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
              <Checkbox
                checked={v.sensitive}
                onCheckedChange={(checked) =>
                  replace({
                    ...v,
                    sensitive: checked === true,
                    isSet: false,
                    value: v.sensitive ? "" : v.value,
                  })
                }
              />
              敏感
            </label>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={"移除变量 " + (index + 1)}
              onClick={() =>
                edit({
                  ...env,
                  variables: variables.filter((_, i) => i !== index),
                })
              }
            >
              <X size={14} />
            </Button>
          </div>
        );
      })}
    </section>
  );
}

export function EnvironmentSummary({ env }: { env: Env }) {
  if (!env.files.length && !env.variables.length)
    return <span className="text-muted">未设置</span>;
  return (
    <div className="flex gap-2 flex-wrap select-text">
      {env.files.map((path, i) => (
        <code key={i} className="text-xs rounded bg-rail py-1 px-2 break-all">
          {path}
        </code>
      ))}
      {env.variables.map((v) => (
        <span
          key={v.name}
          className="inline-flex items-center gap-1 text-xs rounded bg-rail py-1 px-2 min-w-0"
        >
          <code className="break-all">{v.name}</code>
          {v.sensitive && (
            <>
              <KeyRound size={12} />
              <span className="shrink-0 text-muted">已设置</span>
            </>
          )}
        </span>
      ))}
    </div>
  );
}
