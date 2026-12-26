import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import { Events } from "../../runtime";
import { readSnapshot, isActive, memberFailures } from "./runtime";
export type ServiceSummary = {
  services: { id: string; command: string }[];
  groups: { id: string; name: string; serviceIds: string[] }[];
};
type Action = "StartService" | "StopService" | "RestartService";

export class ServiceRuntime<T extends ServiceSummary = ServiceSummary> {
  saved?: T;
  protected disposed = false;
  snapshot?: ReturnType<typeof readSnapshot>;
  statusError = "";
  readonly failures = new Map<string, string>();
  readonly pending = new Map<string, Action>();
  readonly pendingGroups = new Set<string>();
  readonly groupErrors = new Map<string, string>();
  private lastAction = new Map<string, symbol>();
  private reading = false;
  private queued = false;
  constructor(
    readonly id: string,
    protected notify: () => void,
  ) {}

  dispose() {
    this.disposed = true;
  }
  // 简览只读已保存的配置。主窗口在操作前还需同步本地草稿。
  protected prepareStart?(): Promise<void>;
  protected prepareGroupStop?(id: string): Promise<void>;

  async refresh() {
    if (this.reading) {
      this.queued = true;
      return;
    }
    this.reading = true;
    do {
      this.queued = false;
      try {
        const next = readSnapshot(await api.ServiceStates(this.id));
        if (this.snapshot && next.version < this.snapshot.version) continue;
        // 另一个窗口可能已经重试成功。保留未发生变化的成员错误。
        for (const id of this.failures.keys()) {
          const before = this.snapshot?.states.get(id);
          const after = next.states.get(id);
          if (
            (after?.status === "running" || after?.status === "stopped") &&
            (before?.runId !== after.runId || before.status !== after.status)
          )
            this.failures.delete(id);
        }
        this.snapshot = next;
        this.statusError = "";
      } catch (err) {
        this.statusError = "读取运行状态失败 · " + String(err);
      }
      if (!this.disposed) this.notify();
    } while (this.queued && !this.disposed);
    this.reading = false;
  }
  async runGroup(id: string, action: "StartGroup" | "StopGroup") {
    if (this.pendingGroups.has(id)) return;
    this.pendingGroups.add(id);
    this.groupErrors.delete(id);
    this.notify();
    try {
      if (action === "StartGroup") await this.prepareStart?.();
      else await this.prepareGroupStop?.(id);
      if (this.disposed) return;
      const group = this.saved?.groups.find((g) => g.id === id);
      if (!group?.serviceIds.length)
        throw new Error("请先保存服务组并添加成员");
      // 同一个成员可能从多个组或单服务按钮操作，只展示最近一次操作的错误。
      const ticket = Symbol();
      for (const member of group.serviceIds) {
        this.lastAction.set(member, ticket);
        this.failures.delete(member);
      }
      const results = await api[action](this.id, id);
      for (const [member, error] of memberFailures(results, group.serviceIds))
        if (this.lastAction.get(member) === ticket)
          this.failures.set(member, error);
    } catch (err) {
      this.groupErrors.set(id, String(err));
    } finally {
      this.pendingGroups.delete(id);
      if (!this.disposed) {
        this.notify();
        void this.refresh();
      }
    }
  }
  async run(id: string, action: Action) {
    const pending = this.pending.get(id);
    if (pending && (action !== "StopService" || pending === "StopService"))
      return;
    this.pending.set(id, action);
    const ticket = Symbol();
    this.lastAction.set(id, ticket);
    this.failures.delete(id);
    this.notify();
    try {
      if (action !== "StopService") {
        await this.prepareStart?.();
        if (!this.saved?.services.some((s) => s.id === id))
          throw new Error("请检查并保存配置后再启动");
      }
      if (this.disposed || this.pending.get(id) !== action) return;
      await api[action](this.id, id);
    } catch (err) {
      if (this.lastAction.get(id) === ticket)
        this.failures.set(id, String(err));
    } finally {
      if (this.pending.get(id) === action) this.pending.delete(id);
      if (!this.disposed) {
        this.notify();
        void this.refresh();
      }
    }
  }
  get active() {
    return [...(this.snapshot?.states.values() ?? [])].some(isActive);
  }
}
export function watchServices(books: ReadonlyMap<string, ServiceRuntime>) {
  return Events.On("service:changed", ({ data }) => {
    if (
      !data ||
      typeof data !== "object" ||
      !("workspaceId" in data) ||
      typeof data.workspaceId !== "string" ||
      !("version" in data) ||
      typeof data.version !== "number" ||
      !Number.isSafeInteger(data.version)
    )
      return;
    const book = books.get(data.workspaceId);
    if (book && data.version > (book.snapshot?.version ?? -1))
      void book.refresh();
  });
}
