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
  Settings as SettingsIcon,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  Settings2,
} from "lucide-react";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import "./shell.css";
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
      <Button disabled={busy} onClick={add} size="lg">
        <FolderPlus size={16} />
        选择目录
      </Button>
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
  const { terminals, update, addTerminal, closeTerminal } = useTerminals(
    { current, change, dispatch },
    locked,
  );
  const appShell = useAppShell(editors);
  const books = useServices(items, editors);
  const [settings, setSettings] = useState(false);
  const [requested, setRequested] = useState("");
  // 在 Ready 前订阅，等布局恢复完成再应用来自简览的选择。
  useLayoutEffect(() => {
    const stopOpen = Events.On("desktop:open", ({ data }) => {
      if (document.querySelector("[data-config-editor]")) return;
      if (typeof data === "string" && data) {
        setSettings(false);
        setRequested(data);
      }
    });
    const stopSettings = Events.On("desktop:settings", () => {
      if (document.querySelector("[data-config-editor]")) return;
      setRequested("");
      setSettings(true);
    });

    return () => {
      stopOpen();
      stopSettings();
    };
  }, []);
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
          dispatch({ type: "missing", id: view.id, target });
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
  }, [sidebarOpen, current, settings]);
  if (initError)
    return (
      <main
        role="alert"
        className="h-full overflow-auto pt-12 px-5 text-danger"
      >
        {initError}{" "}
        <Button variant="outline" onClick={() => window.location.reload()}>
          重新加载
        </Button>
      </main>
    );
  const add = () => choose();
  const expanded = !!items && sidebarOpen;
  // 图标栏占 48px，标题再留 40px，避开原生窗口控制按钮。
  const title = (
    <div className="window-bar bar gap-2 pl-[40px] pr-2 bg-panel shrink-0">
      <span className="flex-1 font-semibold tracking-wide">工作台</span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted"
        title={expanded ? "收起侧边栏" : "展开侧边栏"}
        aria-label={expanded ? "收起侧边栏" : "展开侧边栏"}
        aria-expanded={expanded}
        aria-controls="workspaces"
        disabled={!items}
        onClick={() => dispatch({ type: "toggleSidebar" })}
      >
        {expanded ? <PanelLeftClose /> : <PanelLeftOpen />}
      </Button>
    </div>
  );
  return (
    <div
      inert={locked}
      className="workspace-window flex h-full overflow-hidden"
    >
      <nav className="flex flex-col shrink-0 w-[48px] bg-panel items-center pb-2">
        <div className="window-bar bar w-full mb-2" />
        <Button
          variant="ghost"
          size="icon-lg"
          className="text-muted aria-[current=true]:bg-selected aria-[current=true]:text-accent"
          title="工作区"
          aria-label="工作区"
          aria-current={!settings}
          onClick={() => setSettings(false)}
        >
          <Layers className="size-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-lg"
          className="relative mt-auto text-muted aria-[current=true]:bg-selected aria-[current=true]:text-accent"
          title={appShell.dirty ? "应用设置 · 未保存" : "应用设置"}
          aria-label="应用设置"
          aria-current={settings}
          onClick={() => setSettings(true)}
        >
          <SettingsIcon className="size-5" />
          {appShell.dirty && (
            <span
              className="absolute top-1 right-1 size-1.5 bg-accent rounded-full"
              aria-label="未保存"
            />
          )}
        </Button>
      </nav>
      {settings && (
        <Settings
          settings={appShell}
          disabled={busy || locked}
          back={() => setSettings(false)}
          exitError={exitError}
        />
      )}
      <div
        className={
          settings
            ? "invisible absolute inset-y-0 left-[48px] right-0"
            : "flex-1 min-w-0"
        }
        inert={settings}
        aria-hidden={settings}
      >
        <Group
          className="h-full"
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
              {title}
              <aside
                id="workspaces"
                className="bg-panel border-l h-[calc(100%-var(--window-bar-height))]"
              >
                <header className="flex items-center h-[44px] justify-between pl-4 pr-2 text-muted text-xs">
                  <h2 className="font-semibold">工作区</h2>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="添加工作区"
                    aria-label="添加工作区"
                    disabled={busy || !items}
                    onClick={add}
                  >
                    <Plus size={17} />
                  </Button>
                </header>
                <ul className="px-2 overflow-auto h-[calc(100%-44px)]">
                  {items?.map((item) => {
                    const { expanded } = viewFor(layout, item.id);
                    const services = books.get(item.id);
                    const selected = current?.id === item.id;
                    return (
                      <li key={item.id}>
                        <div className="flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            ref={selected ? active : null}
                            className="row min-w-0 w-auto flex-1 justify-start px-2.5 font-normal"
                            aria-current={selected}
                            title={item.path}
                            disabled={busy}
                            onClick={() => open(item.id, "workspace")}
                            onDoubleClick={() =>
                              open(item.id, "workspace", true)
                            }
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
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="text-muted"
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
                          </Button>
                        </div>
                        {expanded && (
                          <div className="ml-4 pl-2 border-l mb-1">
                            {services && (
                              <ServiceRows
                                book={services}
                                disabled={busy || locked}
                                active={selected ? view?.active : undefined}
                                open={(target, pin) =>
                                  open(item.id, target, pin)
                                }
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
            <Tabs
              className="h-full gap-0"
              value={view?.active ?? ""}
              onValueChange={(target) =>
                current &&
                dispatch({ type: "activate", id: current.id, target })
              }
            >
              <main className="flex flex-col h-full min-w-0" aria-busy={busy}>
                <div className="flex shrink-0 h-[var(--window-bar-height)] bg-panel">
                  {!expanded && title}
                  <div className="bar min-w-0 flex-1 px-1 window-bar">
                    <WorkspaceTabs
                      current={current}
                      view={view}
                      busy={busy || locked}
                      states={book?.snapshot?.states}
                      services={book?.saved?.services}
                      terminals={terminals}
                      addTerminal={addTerminal}
                      closeTerminal={closeTerminal}
                      dispatch={dispatch}
                      refresh={refresh}
                    />
                  </div>
                </div>
                <div className="flex flex-col flex-1 overflow-auto">
                  <LogWarning disabled={busy || locked} />
                  {book?.statusError && (
                    <div role="alert" className="text-danger px-5 py-2">
                      {book.statusError}{" "}
                      <Button variant="outline" onClick={() => book.refresh()}>
                        重试
                      </Button>
                    </div>
                  )}
                  {book?.error && !book.saved && tab && isService(tab) && (
                    <div role="alert" className="text-danger px-5 py-2">
                      {book.error}{" "}
                      <Button variant="outline" onClick={() => book.load()}>
                        重试
                      </Button>
                    </div>
                  )}
                  {!settings && exitError && (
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
                      <Button variant="outline" onClick={retrySave}>
                        重试
                      </Button>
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
                        <Button variant="outline" onClick={refresh}>
                          重新加载
                        </Button>
                      ) : (
                        "正在加载工作区…"
                      )}
                    </div>
                  ) : !current ? (
                    <Welcome add={add} busy={busy} />
                  ) : !tab ? (
                    <Button
                      variant="outline"
                      className="m-auto"
                      disabled={busy}
                      onClick={() => open(current.id, "workspace")}
                    >
                      <Settings2 size={15} />
                      打开工作区配置
                    </Button>
                  ) : null}
                  {ready && !settings && current && tab?.target === "vcs" && (
                    <TabsContent value="vcs" className="flex min-h-0 flex-1">
                      <Suspense
                        fallback={
                          <div className="m-auto text-muted">
                            正在加载版本管理…
                          </div>
                        }
                      >
                        <VCSPage key={current.id} id={current.id} />
                      </Suspense>
                    </TabsContent>
                  )}
                  {items?.map((item) => (
                    <ConfigPage
                      key={item.id}
                      current={item}
                      exitError={exitError}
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
                        !settings &&
                        item.id === current?.id &&
                        tab &&
                        isConfig(tab)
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
                                !settings &&
                                item.id === current?.id &&
                                tab?.target === target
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
                              !settings &&
                              item.id === current?.id &&
                              tab?.target === target
                            }
                            disabled={busy || locked}
                            update={update}
                          />
                        )),
                    )}
                </div>
              </main>
            </Tabs>
          </Panel>
        </Group>
      </div>
    </div>
  );
}
