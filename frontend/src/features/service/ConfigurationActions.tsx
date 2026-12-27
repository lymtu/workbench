import { useLayoutEffect, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ConfigDialog } from "../workspace/ConfigDialog";
import type { WorkspaceServices } from "./useServices";
import type { Draft } from "./configuration";

export function EditConfiguration<T>({
  book,
  title,
  subject,
  adding,
  disabled,
  initial,
  apply,
  children,
}: {
  book: WorkspaceServices;
  title: string;
  subject?: string;
  adding?: boolean;
  disabled: boolean;
  initial: T;
  apply: (value: T) => Draft;
  children: (value: T, edit: (next: T) => void) => ReactNode;
}) {
  const [draft, setDraft] = useState<T>();
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    if (draft === undefined) return;
    book.markDirty(true);
    return () => book.markDirty(false);
  }, [book, draft]);
  function edit(next: T | undefined) {
    setDraft(next);
    setError("");
  }
  return (
    <ConfigDialog
      {...{ title, subject, adding, disabled, error }}
      saving={book.saving}
      reset={() => edit(undefined)}
      save={async () => {
        if (!draft && !adding) return true;
        const issue = await book.save(apply(draft ?? initial));
        if (issue) setError(issue);
        else edit(undefined);
        return !issue;
      }}
    >
      {children(draft ?? initial, edit)}
    </ConfigDialog>
  );
}

export function DeleteConfiguration({
  book,
  title,
  disabled,
  remove,
  children,
  reason,
}: {
  book: WorkspaceServices;
  title: string;
  disabled: boolean;
  remove: () => Draft;
  children: ReactNode;
  reason?: string;
}) {
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!book.saving) {
          setOpen(value);
          setError("");
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={title}
          title={reason || title}
          disabled={disabled || book.saving || !!reason}
          className="text-muted hover:text-danger"
        >
          <Trash2 />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>{title}？</AlertDialogTitle>
        <AlertDialogDescription className="break-all">
          {children}
        </AlertDialogDescription>
        {error && (
          <p role="alert" className="text-danger break-all">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={book.saving}>取消</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={disabled || book.saving || !!reason}
            onClick={async () => {
              const issue = await book.save(remove());
              if (issue) setError(issue);
              else setOpen(false);
            }}
          >
            确认删除
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
