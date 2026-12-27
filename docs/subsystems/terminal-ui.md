# 终端界面

[服务终端](service-ui.md#状态与终端)和普通终端共用 xterm.js 与字节流。服务终端仅在运行中允许输入及 PTY 尺寸调整。收到跨运行边界的输出帧时，先禁用输入，等 xterm 解析完历史字节与复位分隔线，再根据当前只读状态恢复输入并解析本轮输出。截断后以实际返回的起始偏移确定边界，旧程序的终端查询不会向新进程回写。以下标签生命周期描述普通终端。

[工作区标签栏](../../frontend/src/features/workspace/WorkspaceTabs.tsx) 的 `+` 菜单提供「终端」。目录不可用时禁用此项。[终端标签操作](../../frontend/src/features/workspace/useTerminals.ts) 使用已保存的 Shell 配置，追加并激活独立固定标签，保留现有配置预览。标题使用 Go 返回的 Shell 名称。

## 标签与会话

- [工作区布局](workspace-ui.md) 使用 `terminal:<UUIDv4>` 标识标签。工作区 ID 与标签标识一起定位会话。运行 ID、输入和输出只保留在内存中。
- [终端面板](../../frontend/src/features/workspace/TerminalPanel.tsx) 等待窗口就绪后为每个恢复的标签调用 `OpenTerminal`，包括隐藏的工作区。重启应用创建新 Shell，不重放命令。启动失败可以重试或关闭。
- 第一次显示时加载 [xterm.js 与 Fit](../../frontend/src/features/terminal/TerminalScreen.tsx)。切换标签或工作区只隐藏视图，保留现有连接、滚动位置和最多 3000 行回滚。显示时聚焦输入区。容器变化、标签显示和窗口恢复时重新测量，串行提交有效行列数。隐藏或尺寸为零时跳过。
- Shell 自然退出时保留输出并禁用输入。缩放窗口或切回标签时，xterm 继续适配容器，界面停止向 Go 提交尺寸。用户关闭标签时调用 `CloseTerminal`，由桌面端判断是否需要确认。停止失败或取消时保留标签，关闭成功才移除。卸载视图释放流连接、重连定时器、尺寸监听和 xterm 实例。

## 传输

[流连接](../../frontend/src/features/terminal/transport.ts) 为每个运行 ID 建立两条 Wails Stream，[桌面连接](terminal-bridge.md#字节流)定义请求和响应格式。终端字节直接交给 xterm，React 只接收连接、退出、截断和错误提示。

- `terminal-output` 使用 `bigint` 记录已消费的字节偏移。等待 xterm 写入完成后再请求下一帧。没有负载表示尾部读完。重连时也等待在途写入完成，忽略旧流迟到的消息。
- 起始偏移超过已消费位置表示有输出丢失。界面显示截断字节数，重置 xterm，并在容器可见时请求前台程序重绘。截断的控制序列可能导致全屏程序画面不完整。
- `terminal-input` 按序发送输入，每帧至多 4096 个 UTF-16 单元，保留完整代理对。收到单字节 `1` 后才发送下一帧。待发送队列最多容纳 262144 个 UTF-16 单元，超限拒绝本次输入并提示。断线丢弃待发送内容，重新连接后不重放未确认输入。

## 验证

运行 `npm --prefix frontend test` 和 `npm --prefix frontend run build`。[组件测试](../../frontend/src/features/workspace/WorkspaceView.test.tsx) 覆盖标签创建、恢复、跨工作区隔离、关闭及移除确认。[传输测试](../../frontend/src/features/terminal/transport.test.ts) 覆盖大偏移、断线补读、尾部、输入分块与取消重连。[视图测试](../../frontend/src/features/terminal/TerminalScreen.test.tsx) 使用 xterm 缓冲区验证退出后缩小窗口与切回标签仍可看到输出尾部。实际键盘、输入法、窗口缩放和进程回收需要在桌面端验证。
