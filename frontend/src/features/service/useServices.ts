import { useEffect, useReducer, useState } from "react";
import {
  WorkspaceService as api,
  type Workspace,
} from "../../../bindings/workbench/internal/desktop";
import { Events } from "../../runtime";
import type { Editors } from "../workspace/useExitFlush";
import { ServiceRuntime, watchServices } from "./ServiceRuntime";
import {
  readConfiguration,
  draftError,
  saveError,
  validateSave,
  type Draft,
} from "./configuration";

export class WorkspaceServices extends ServiceRuntime<Draft> {
  error = "";
  private loading = false;
  private writing?: Promise<boolean>;
  get saving() {
    return !!this.writing;
  }
  async load() {
    if (this.loading || this.saved) return;
    this.loading = true;
    this.error = "";
    this.notify();
    try {
      this.saved = readConfiguration(await api.Services(this.id));
    } catch (err) {
      this.error = "读取服务配置失败 · " + String(err);
    } finally {
      this.loading = false;
      if (!this.disposed) this.notify();
    }
  }
  private dirty = false;
  markDirty(value: boolean) {
    this.dirty = value;
  }
  flush = () => this.writing ?? Promise.resolve(!this.dirty);

  async save(draft: Draft) {
    if (this.disposed || this.writing || draft.version !== this.saved?.version)
      return "配置已变更，请重新打开编辑器";
    const error = draftError(draft);
    if (error) return error;
    const request = api
      .SaveServices(this.id, draft)
      .then((result) => {
        this.saved = validateSave(draft, readConfiguration(result));
        return "";
      })
      .catch((err) => saveError(draft, err));
    this.writing = request.then((error) => !error);
    this.notify();
    try {
      return await request;
    } finally {
      this.writing = undefined;
      if (!this.disposed) this.notify();
    }
  }
}

// 每个工作区独立持有已保存配置、在途请求和运行状态，切换标签不销毁。
export function useServices(items: Workspace[] | undefined, editors: Editors) {
  const [books] = useState(() => new Map<string, WorkspaceServices>());
  const [, notify] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    function refresh() {
      for (const book of books.values()) void book.refresh();
    }
    const stop = watchServices(books);
    const shown = Events.On("desktop:show", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      shown();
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
        book = new WorkspaceServices(item.id, notify);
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
