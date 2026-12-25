# 子系统索引

[桌面入口](../../main.go) 创建 Wails 窗口并注册服务。[前端入口](../../frontend/src/main.tsx) 挂载 React 应用。

| 子系统 | 职责 |
| --- | --- |
| [工作区引用与存储](workspace.md) | 目录引用、Shell 配置、布局持久化和退出前保存 |
| [工作区界面](workspace-ui.md) | 列表、配置导航、自动保存、标签与布局恢复 |
| [终端会话](terminal.md) | macOS 伪终端、输入输出缓冲与进程回收 |
| [终端通信](terminal-bridge.md) | 终端会话与工作区关联、Wails 字节流及关闭确认 |
| [终端界面](terminal-ui.md) | 终端标签、键盘输入、尺寸同步与显示恢复 |
| [版本查询](vcs.md) | Git 与 jj 的仓库检测、提交图、文件列表和补丁读取 |
