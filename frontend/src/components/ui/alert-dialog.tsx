import * as Primitive from "@radix-ui/react-alert-dialog";
import type { ComponentProps } from "react";

export const AlertDialog = Primitive.Root;
export const AlertDialogTrigger = Primitive.Trigger;
export const AlertDialogTitle = Primitive.Title;
export const AlertDialogDescription = Primitive.Description;
export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogAction = Primitive.Action;

export function AlertDialogContent(
  props: ComponentProps<typeof Primitive.Content>,
) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 bg-black/35" />
      <Primitive.Content
        className="fixed left-1/2 top-1/2 w-[min(400px,92vw)] max-h-[90vh] overflow-auto -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-surface p-5 shadow-xl"
        {...props}
      />
    </Primitive.Portal>
  );
}
