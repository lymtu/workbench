import { useLayoutEffect, useRef, useState } from "react";
import { FileSearch, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";

export function PathField({
  label,
  value,
  onChange,
  placeholder,
  directory = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  directory?: boolean;
  disabled?: boolean;
}) {
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const revision = useRef(0);
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  const current = useRef(onChange);
  useLayoutEffect(() => {
    current.current = onChange;
  });
  async function choose() {
    const ticket = ++revision.current;
    setSelecting(true);
    setError("");
    try {
      const path = await (directory
        ? WorkspaceService.ChooseServiceDirectory()
        : WorkspaceService.ChooseFile());
      if (typeof path !== "string") throw new Error("路径无效");
      if (path && revision.current === ticket) current.current(path);
    } catch (err) {
      if (revision.current === ticket) setError("选择失败 · " + String(err));
    } finally {
      if (revision.current === ticket) setSelecting(false);
    }
  }
  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-2">
        <Input
          disabled={selecting || disabled}
          aria-label={label}
          className="font-mono"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            setError("");
            onChange(e.target.value);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={selecting || disabled}
          aria-label={"选择" + label}
          title={"选择" + label}
          onClick={choose}
        >
          {directory ? <FolderOpen /> : <FileSearch />}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-danger break-all">
          {error}
        </p>
      )}
    </div>
  );
}
