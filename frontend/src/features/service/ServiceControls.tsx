import { GroupRow } from "./GroupRow";
import { Play, RotateCw, Square } from "lucide-react";
import { isActive, statusText } from "./runtime";
import type { WorkspaceServices } from "./useServices";

export function ServiceControls({
  book,
  id,
  disabled,
  draftKey,
  compact = false,
}: {
  book: WorkspaceServices;
  id: string;
  disabled: boolean;
  draftKey?: string;
  compact?: boolean;
}) {
  const state = book.snapshot?.states.get(id);
  const active = isActive(state);
  const pending = book.pending.get(id);
  const label = active ? "停止" : "启动";
  const command = book.saved?.services.find((s) => s.id === id)?.command;
  return (
    <>
      {!compact && (
        <span className={active ? "text-success" : "text-muted"}>
          {statusText(state)}
        </span>
      )}
      <button
        className={compact ? "icon size-6" : "button"}
        disabled={
          disabled ||
          !book.snapshot ||
          state?.status === "stopping" ||
          (!!pending && (!active || pending === "StopService"))
        }
        aria-label={compact ? label + " " + command : label}
        title={command ? label + " " + command : label}
        onClick={() =>
          !id && draftKey
            ? book.startNew(draftKey)
            : book.run(id, active ? "StopService" : "StartService")
        }
      >
        {active ? (
          <Square className="text-danger" size={13} />
        ) : (
          <Play className="text-success" size={13} />
        )}
        {!compact && label}
      </button>
      {!compact && (active || !!state?.runId) && (
        <button
          className="button"
          disabled={disabled || !!pending || state?.status === "stopping"}
          onClick={() => book.run(id, "RestartService")}
        >
          <RotateCw size={13} />
          重启
        </button>
      )}
    </>
  );
}
export function ServiceMessage({
  book,
  id,
}: {
  book: WorkspaceServices;
  id: string;
}) {
  const state = book.snapshot?.states.get(id);
  const error = book.failures.get(id) || state?.error;
  if (!error && !state?.warnings?.length) return null;
  return (
    <div role="alert" className="text-xs break-all select-text py-1">
      {error && <p className="text-danger">{error}</p>}
      {state?.warnings?.map((warning, i) => (
        <p key={i} className="text-warning">
          {warning}
        </p>
      ))}
    </div>
  );
}

export function ServiceRows({
  book,
  disabled,
  active,
  open,
}: {
  book: WorkspaceServices;
  disabled: boolean;
  active?: string;
  open: (target: `group:${string}` | `config:${string}`, pin?: boolean) => void;
}) {
  return (
    <>
      {book.saved?.services.map(({ id, command }) => {
        const state = book.snapshot?.states.get(id);
        return (
          <div key={id}>
            <div className="flex items-center gap-0.5">
              <button
                className="row min-w-0"
                aria-current={
                  active === "config:" + id || active === "service:" + id
                }
                title={command + " · " + statusText(state)}
                disabled={disabled}
                onClick={() => open(`config:${id}`)}
                onDoubleClick={() => open(`config:${id}`, true)}
              >
                <span
                  className={
                    "size-1.5 mx-1 rounded-full shrink-0 " +
                    (state?.error
                      ? "bg-danger"
                      : isActive(state)
                        ? "bg-success"
                        : "bg-muted/50")
                  }
                />
                <span className="font-mono truncate">{command}</span>
              </button>
              <ServiceControls
                compact
                book={book}
                id={id}
                disabled={disabled}
              />
            </div>
            <ServiceMessage book={book} id={id} />
          </div>
        );
      })}
      {book.saved?.groups.map((group) => (
        <GroupRow
          key={group.id}
          group={group}
          book={book}
          disabled={disabled}
          selected={active === "group:" + group.id}
          open={(pin) => open(`group:${group.id}`, pin)}
        />
      ))}
    </>
  );
}
