import { useEffect, useReducer, useState } from "react";
import {
  WorkspaceService as api,
  type Workspace,
} from "../../../bindings/workbench/internal/desktop";
import { Events } from "../../runtime";
import type { Editors } from "../workspace/useExitFlush";
import { readSnapshot, isActive } from "./runtime";
import {
  readConfiguration,
  draftError,
  reconcile,
  type Draft,
} from "./configuration";

type Action = "StartService" | "StopService" | "RestartService";

export class WorkspaceServices {
  draft?: Draft;
  saved?: Draft;
  error = "";
  snapshot?: ReturnType<typeof readSnapshot>;
  statusError = "";
  readonly failures = new Map<string, string>();
  readonly pending = new Map<string, Action>();
  private enteringSecret = false;
  private disposed = false;
  private timer?: number;
  private loading = false;
  private writing?: Promise<boolean>;
  private reading = false;
  private queued = false;
  constructor(
    readonly id: string,
    private editors: Editors,
    private notify: () => void,
  ) {}
  get saving() {
    return !!this.writing;
  }
  get dirty() {
    return this.draft !== this.saved;
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }
  async load() {
    if (this.loading || this.saved) return;
    this.loading = true;
    this.error = "";
    this.notify();
    try {
      this.saved = this.draft = readConfiguration(await api.Services(this.id));
    } catch (err) {
      this.error = "读取服务配置失败 · " + String(err);
    } finally {
      this.loading = false;
      if (!this.disposed) this.notify();
    }
  }
  // 钥匙串写入成功会清空输入框。等待本次输入结束，避免半途清空。
  beginSecret() {
    clearTimeout(this.timer);
    this.enteringSecret = true;
  }
  endSecret() {
    if (this.enteringSecret) void this.flush();
  }
  edit(draft: Draft) {
    this.draft = draft;
    this.error = draftError(draft);
    clearTimeout(this.timer);
    if (!this.error && !this.enteringSecret)
      this.timer = window.setTimeout(this.flush, 400);
    this.notify();
  }
  reset() {
    if (this.saving) return;
    clearTimeout(this.timer);
    this.draft = this.saved;
    this.error = "";
    this.notify();
  }
  flush = async (): Promise<boolean> => {
    clearTimeout(this.timer);
    this.enteringSecret = false;
    if (this.writing) return this.writing;
    if (!this.dirty) return true;
    this.writing = this.save();
    this.notify();
    try {
      return await this.writing;
    } finally {
      this.writing = undefined;
      if (!this.disposed) this.notify();
    }
  };
  private async save() {
    while (!this.disposed && this.draft && this.dirty) {
      if (this.enteringSecret) return false;
      const sent = this.draft;
      this.error = draftError(sent);
      if (this.error) return false;
      try {
        const services = sent.services.map(({ key, ...fields }) => fields);
        const result = readConfiguration(
          await api.SaveServices(this.id, { ...sent, services }),
        );
        const current = this.draft;
        const next = reconcile(current, sent, result);
        this.saved = current === sent ? next : reconcile(sent, sent, result);
        this.draft = next;
        this.error = "";
      } catch (err) {
        this.error = "保存服务配置失败 · " + String(err);
        return false;
      }
    }
    return !this.disposed;
  }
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
        if (!this.snapshot || next.version >= this.snapshot.version)
          this.snapshot = next;
        this.statusError = "";
      } catch (err) {
        this.statusError = "读取运行状态失败 · " + String(err);
      }
      if (!this.disposed) this.notify();
    } while (this.queued && !this.disposed);
    this.reading = false;
  }
  async startNew(key: string) {
    if (!(await this.flush())) return;
    const service = this.saved?.services.find((s) => s.key === key);
    if (service) await this.run(service.id, "StartService");
  }
  async run(id: string, action: Action) {
    const pending = this.pending.get(id);
    if (pending && (action !== "StopService" || pending === "StopService"))
      return;
    this.pending.set(id, action);
    this.failures.delete(id);
    this.notify();
    try {
      if (action !== "StopService") {
        const results = await Promise.all([
          this.flush(),
          this.editors.get("app")?.flush(),
          this.editors.get(this.id)?.flush(),
        ]);
        if (
          results.includes(false) ||
          this.dirty ||
          !this.saved?.services.some((s) => s.id === id)
        )
          throw new Error("请检查并保存配置后再启动");
      }
      if (this.disposed || this.pending.get(id) !== action) return;
      await api[action](this.id, id);
    } catch (err) {
      if (this.pending.get(id) === action) this.failures.set(id, String(err));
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

// 每个工作区独立持有配置草稿、在途请求和运行状态，切换标签不销毁。
export function useServices(items: Workspace[] | undefined, editors: Editors) {
  const [books] = useState(() => new Map<string, WorkspaceServices>());
  const [, notify] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    function refresh() {
      for (const book of books.values()) void book.refresh();
    }
    const stop = Events.On("service:changed", ({ data }) => {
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
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      for (const book of books.values()) {
        book.dispose();
        editors.delete("services:" + book.id);
      }
      books.clear();
    };
  }, [books, editors]);
  useEffect(() => {
    for (const [id, book] of books)
      if (!items?.some((item) => item.id === id)) {
        book.dispose();
        books.delete(id);
        editors.delete("services:" + id);
      }
    for (const item of items ?? []) {
      let book = books.get(item.id);
      if (!book) {
        book = new WorkspaceServices(item.id, editors, notify);
        books.set(item.id, book);
        void book.load();
        void book.refresh();
      }
      editors.set("services:" + item.id, {
        name: item.name + " 服务",
        flush: book.flush,
      });
    }
  }, [items, books, editors]);
  return books;
}
