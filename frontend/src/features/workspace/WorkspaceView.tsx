import { Events } from "../../runtime";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
} from "react";
import {
  CircleAlert,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Plus,
  Terminal,
  ChevronRight,
  Settings2,
} from "lucide-react";
import * as Tabs from "@radix-ui/react-tabs";
import { Group, Panel, Separator } from "react-resizable-panels";
import { ConfigPage } from "./ConfigPage";
import { useTerminals, terminalKey } from "./useTerminals";
import { TerminalPanel } from "./TerminalPanel";
import { ServiceRows } from "../service/ServiceControls";
import { ServicePanel } from "../service/ServicePanel";
import { useServices } from "../service/useServices";
import { LogWarning } from "./LogSettings";
import { Settings, useAppShell } from "./AppShell";
import { viewFor, isTerminal, isService, isConfig } from "./layout";
import { useWorkspaces } from "./useWorkspaces";
import { useExitFlush } from "./useExitFlush";
import { WorkspaceTabs } from "./WorkspaceTabs";

const VCSPage = lazy(() => import("../vcs/VCSPage"));

function Welcome({ add, busy }: { add: () => void; busy: boolean }) {
  return (
    <section className="m-auto px-6 pb-10 text-center">
      <div aria-hidden className="illustration mx-auto grid place-items-center">
        <div className="folder">
          <Plus size={22} />
        </div>
      </div>
      <h1 className="font-semibold text-xl">添加第一个工作区</h1>
      <p className="mt-2 mb-5 text-muted">
        选择一个本地目录。工作台会保留目录中的原有文件。
      </p>
      <button disabled={busy} onClick={add} className="button primary">
        <FolderPlus size={16} />
        选择目录
      </button>
    </section>
  );
}

export function WorkspaceView() {
  const {
    items,
    current,
    busy,
    error,
    refresh,
    change,
    choose,
    remove,
    layout,
    open,
    dispatch,
    saveError,
    retrySave,
    jump,
    layoutWrites,
  } = useWorkspaces();
  const { ready, editors, locked, exitError, initError } = useExitFlush(
    layoutWrites,
    busy,
  );
  const { terminals, update, prepare, addTerminal, closeTerminal } =
    useTerminals({ current, change, dispatch }, editors, locked);
  const appShell = useAppShell(editors);
  const books = useServices(items, editors);
  const [settings, setSettings] = useState(false);
  const [requested, setRequested] = useState("");
  // 在 Ready 前订阅，等布局恢复完成再应用来自简览的选择。
  useLayoutEffect(() => {
    const stopOpen = Events.On("desktop:open", ({ data }) => {
      if (typeof data === "string" && data) {
        setSettings(false);
        setRequested(data);
      }
    });
    const stopSettings = Events.On("desktop:settings", () => {
      setRequested("");
      setSettings(true);
    });
    const stopHide = Events.On("desktop:hide", () => {
      for (const editor of editors.values()) void editor.flush();
    });
    return () => {
      stopOpen();
      stopSettings();
      stopHide();
    };
  }, [editors]);
  useEffect(() => {
    if (!items || busy || locked || !requested) return;
    if (items.some((i) => i.id === requested))
      dispatch({ type: "select", id: requested });
    setRequested("");
  }, [items, busy, locked, requested, dispatch]);
  const book = current && books.get(current.id);
  useEffect(() => {
    for (const view of layout.views) {
      const saved = books.get(view.id)?.saved;
      if (!saved) continue;
      for (const { target } of view.tabs) {
        if (
          (target.startsWith("group:") &&
            !saved.groups.some((g) => target === "group:" + g.id)) ||
          ((target.startsWith("config:") || target.startsWith("service:")) &&
            !saved.services.some((s) => target.endsWith(":" + s.id)))
        )
          dispatch({ type: "close", id: view.id, target });
      }
    }
  });
  const { sidebarOpen } = layout;
  const group = useRef<HTMLDivElement>(null);
  const separator = useRef<HTMLDivElement>(null);
  const view = current && viewFor(layout, current.id);
  const tab = view?.tabs.find((t) => t.target === view.active);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView?.({ block: "nearest" });
  }, [sidebarOpen, current]);
  if (initError)
    return (
      <main role="alert" className="p-5 text-danger">
        {initError}{" "}
        <button className="button" onClick={() => window.location.reload()}>
          重新加载
        </button>
      </main>
    );
  const add = () => choose();
  return (
    <div inert={locked} className="flex h-screen overflow-hidden">
      <Settings
        shell={appShell}
        disabled={busy || locked}
        open={settings}
        onOpenChange={setSettings}
      />
      <nav className="bg-rail border-r p-2">
        <button
          className="icon size-9"
          title="工作区"
          aria-label="工作区"
          aria-controls="workspaces"
          aria-expanded={sidebarOpen}
          disabled={!items}
          onClick={() => dispatch({ type: "toggleSidebar" })}
        >
          <Layers size={20} />
        </button>
      </nav>
      <Group
        className="flex-1 min-w-0"
        elementRef={group}
        onLayoutChanged={(sizes, meta) => {
          // 回调发生在 DOM 应用新尺寸之前，按已完成的百分比换算像素。
          if (
            meta.isUserInteraction &&
            group.current &&
            separator.current &&
            Number.isFinite(sizes.sidebar)
          )
            dispatch({
              type: "resize",
              width:
                ((group.current.clientWidth - separator.current.offsetWidth) *
                  sizes.sidebar) /
                100,
            });
        }}
      >
        {sidebarOpen && items && (
          <Panel
            id="sidebar"
            defaultSize={layout.sidebarWidth}
            minSize={160}
            maxSize={640}
            groupResizeBehavior="preserve-pixel-size"
          >
            <aside id="workspaces" className="bg-panel h-full">
              <header className="bar justify-between pl-4 pr-2">
                <h2 className="font-semibold">工作区</h2>
                <button
                  className="icon size-7"
                  title="添加工作区"
                  aria-label="添加工作区"
                  disabled={busy || !items}
                  onClick={add}
                >
                  <Plus size={17} />
                </button>
              </header>
              <ul className="p-2 overflow-auto h-[calc(100%-44px)]">
                {items?.map((item) => {
                  const { expanded } = viewFor(layout, item.id);
                  const services = books.get(item.id);
                  const selected = current?.id === item.id;
                  return (
                    <li key={item.id}>
                      <div className="flex items-center gap-0.5">
                        <button
                          ref={selected ? active : null}
                          className="row min-w-0"
                          aria-current={selected}
                          title={item.path}
                          disabled={busy}
                          onClick={() => open(item.id, "workspace")}
                          onDoubleClick={() => open(item.id, "workspace", true)}
                        >
                          {selected ? (
                            <FolderOpen size={16} />
                          ) : (
                            <Folder size={16} />
                          )}
                          <span className="truncate">{item.name}</span>
                          {!item.available && (
                            <CircleAlert
                              size={14}
                              className="text-warning ml-auto"
                              aria-label="目录不可用"
                            />
                          )}
                        </button>
                        <button
                          className="icon size-6"
                          aria-label={
                            (expanded ? "收起 " : "展开 ") + item.name
                          }
                          aria-expanded={expanded}
                          disabled={busy}
                          onClick={() =>
                            dispatch({ type: "expand", id: item.id })
                          }
                        >
                          <ChevronRight
                            size={14}
                            className={expanded ? "rotate-90" : ""}
                          />
                        </button>
                      </div>
                      {expanded && (
                        <div className="ml-4 pl-2 border-l mb-1">
                          <button
                            className="row text-muted"
                            disabled={busy}
                            aria-current={selected && view?.active === "shell"}
                            onClick={() => open(item.id, "shell")}
                            onDoubleClick={() => open(item.id, "shell", true)}
                          >
                            <Terminal size={14} />
                            Shell 路径
                          </button>
                          {services && (
                            <ServiceRows
                              book={services}
                              disabled={busy || locked}
                              active={selected ? view?.active : undefined}
                              open={(target, pin) => open(item.id, target, pin)}
                            />
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
                {items?.length === 0 && (
                  <li className="px-2 py-1 text-muted text-xs">暂无工作区</li>
                )}
              </ul>
            </aside>
          </Panel>
        )}
        {sidebarOpen && items && (
          <Separator
            elementRef={separator}
            className="w-px bg-line hover:bg-accent focus:bg-accent"
            aria-label="调整工作区列表宽度"
          />
        )}
        <Panel id="content" minSize="40%">
          <Tabs.Root
            className="h-full"
            value={view?.active ?? ""}
            onValueChange={(target) =>
              current && dispatch({ type: "activate", id: current.id, target })
            }
          >
            <main className="flex flex-col h-full min-w-0" aria-busy={busy}>
              <WorkspaceTabs
                current={current}
                view={view}
                busy={busy || locked}
                states={book?.snapshot?.states}
                groups={book?.saved?.groups}
                services={book?.saved?.services}
                terminals={terminals}
                addTerminal={addTerminal}
                closeTerminal={closeTerminal}
                dispatch={dispatch}
                refresh={refresh}
              />
              <div className="flex flex-col flex-1 overflow-auto">
                <LogWarning disabled={busy || locked} />
                {book?.statusError && (
                  <div role="alert" className="text-danger px-5 py-2">
                    {book.statusError}{" "}
                    <button className="button" onClick={() => book.refresh()}>
                      重试
                    </button>
                  </div>
                )}
                {book?.error && !book.saved && tab && isService(tab) && (
                  <div role="alert" className="text-danger px-5 py-2">
                    {book.error}{" "}
                    <button className="button" onClick={() => book.load()}>
                      重试
                    </button>
                  </div>
                )}
                {exitError && (
                  <div
                    role="alert"
                    className="text-danger bg-panel border-b py-2 px-5 break-all"
                  >
                    {exitError}
                  </div>
                )}
                {saveError && (
                  <div
                    role="alert"
                    className="text-danger bg-panel border-b py-2 px-5 break-all"
                  >
                    {saveError}{" "}
                    <button className="button" onClick={retrySave}>
                      重试
                    </button>
                  </div>
                )}
                {error && (
                  <div
                    role="alert"
                    className="text-danger bg-panel border-b py-3 px-5 break-all"
                  >
                    {error}
                  </div>
                )}
                {!items ? (
                  <div className="m-auto text-muted">
                    {error ? (
                      <button className="button" onClick={refresh}>
                        重新加载
                      </button>
                    ) : (
                      "正在加载工作区…"
                    )}
                  </div>
                ) : !current ? (
                  <Welcome add={add} busy={busy} />
                ) : !tab ? (
                  <button
                    className="m-auto button"
                    disabled={busy}
                    onClick={() => open(current.id, "workspace")}
                  >
                    <Settings2 size={15} />
                    打开工作区配置
                  </button>
                ) : null}
                {ready && current && tab?.target === "vcs" && (
                  <Tabs.Content value="vcs" className="flex min-h-0 flex-1">
                    <Suspense
                      fallback={
                        <div className="m-auto text-muted">
                          正在加载版本管理…
                        </div>
                      }
                    >
                      <VCSPage key={current.id} id={current.id} />
                    </Suspense>
                  </Tabs.Content>
                )}
                {items?.map((item) => (
                  <ConfigPage
                    key={item.id}
                    current={item}
                    appShell={appShell}
                    book={books.get(item.id)}
                    locate={(id) => open(item.id, `config:${id}`)}
                    openService={(id) =>
                      dispatch({
                        type: "terminal",
                        id: item.id,
                        target: `service:${id}`,
                      })
                    }
                    choose={choose}
                    remove={remove}
                    busy={busy || locked}
                    tab={
                      item.id === current?.id && tab && isConfig(tab)
                        ? tab
                        : undefined
                    }
                    jump={jump?.id === item.id ? jump.ticket : undefined}
                    editors={editors}
                    onScroll={(top) =>
                      tab &&
                      dispatch({
                        type: "scroll",
                        id: item.id,
                        target: tab.target,
                        top,
                      })
                    }
                  />
                ))}
                {ready &&
                  items?.map((item) => {
                    const services = books.get(item.id);
                    return (
                      services &&
                      viewFor(layout, item.id)
                        .tabs.filter(isService)
                        .map(({ target }) => (
                          <ServicePanel
                            key={terminalKey(item.id, target)}
                            book={services}
                            target={target}
                            active={
                              item.id === current?.id && tab?.target === target
                            }
                            disabled={busy || locked}
                          />
                        ))
                    );
                  })}
                {ready &&
                  items?.flatMap((item) =>
                    viewFor(layout, item.id)
                      .tabs.filter(isTerminal)
                      .map(({ target }) => (
                        <TerminalPanel
                          key={terminalKey(item.id, target)}
                          id={item.id}
                          target={target}
                          state={terminals.get(terminalKey(item.id, target))}
                          active={
                            item.id === current?.id && tab?.target === target
                          }
                          disabled={busy || locked}
                          update={update}
                          prepare={prepare}
                        />
                      )),
                  )}
              </div>
            </main>
          </Tabs.Root>
        </Panel>
      </Group>
    </div>
  );
}
