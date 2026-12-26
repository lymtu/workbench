import type { ComponentProps } from "react";

export function ServiceLabel({
  open,
  ...props
}: ComponentProps<"button"> & { open?: (pin?: boolean) => void }) {
  if (!open)
    return (
      <span className={props.className} title={props.title}>
        {props.children}
      </span>
    );
  return (
    <button
      {...props}
      onClick={() => open()}
      onDoubleClick={() => open(true)}
    />
  );
}
