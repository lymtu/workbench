import { createContext, useContext, useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";

export const ExitError = createContext("");

export function ConfigDialog({
  title,
  subject,
  adding = false,
  disabled,
  saving,
  error,
  reset,
  save,
  children,
}: {
  title: string;
  subject?: string;
  adding?: boolean;
  disabled: boolean;
  saving: boolean;
  error: string;
  reset: () => void;
  save: () => Promise<boolean>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const exitError = useContext(ExitError);
  const label = subject ? title + " " + subject : title;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          aria-label={label}
          title={title}
          variant={adding ? "outline" : "ghost"}
          size={adding ? "sm" : "icon-sm"}
          disabled={disabled || saving}
        >
          {adding ? (
            <>
              <Plus />
              {title}
            </>
          ) : (
            <Pencil className="text-muted" />
          )}
        </Button>
      </DialogTrigger>
      <DialogContent
        data-config-editor=""
        aria-describedby={undefined}
        showCloseButton={!saving}
        className="flex flex-col p-0 gap-0 overflow-hidden sm:max-w-xl"
      >
        <DialogTitle className="px-5 py-4 border-b text-base">
          {title}
        </DialogTitle>
        <div className="overflow-y-auto min-h-0 px-5 py-4">
          <fieldset
            className="min-w-0 space-y-4"
            disabled={disabled || saving}
            autoCapitalize="off"
            spellCheck={false}
          >
            {children}
          </fieldset>
        </div>
        <DialogFooter className="shrink-0 border-t px-5 py-3 items-center flex-row justify-end">
          {exitError && (
            <p className="mr-auto text-danger text-xs break-all">{exitError}</p>
          )}
          {error && (
            <p
              role="alert"
              className="mr-auto text-danger text-xs break-all max-h-[20vh] overflow-auto select-text"
            >
              {error}
            </p>
          )}
          <DialogClose asChild>
            <Button variant="outline" disabled={saving}>
              取消
            </Button>
          </DialogClose>
          <Button
            disabled={saving || disabled}
            onClick={async () => {
              if (await save()) setOpen(false);
            }}
          >
            {saving ? "正在保存…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
