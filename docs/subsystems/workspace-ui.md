# 工作区主窗口

[根路由](../../frontend/src/main.tsx) 挂载[工作区视图](../../frontend/src/features/workspace/WorkspaceView.tsx)。界面跟随系统浅色或深色外观。最左侧图标切换工作区列表的显示，点击列表行切换右侧的目录详情。启动时默认选中第一项。当前选中项和列表显隐只保存在窗口内。

[工作区状态](../../frontend/src/features/workspace/useWorkspaces.ts) 通过生成的 Wails 绑定调用[工作区引用操作](workspace.md)。主窗口首次挂载、重新获得焦点或点击刷新时读取目录可用性。读取失败保留上次列表，首次读取失败可重新加载。

- 添加和重新定位成功后按返回的 ID 更新列表并选中该项。取消选择或操作失败时保留原有列表与选择。
- 移除前显示完整路径，确认后调用移除接口，成功后选中剩余的第一项。
- 写操作期间暂停切换、刷新和其他写操作。较早发起的读取即使稍后返回，也不能覆盖较新的读取或写入结果。

在仓库根目录运行 `npm --prefix frontend test` 和 `npm --prefix frontend run build`。组件测试模拟桌面绑定，覆盖加载重试、取消、重复添加、过期读取、重新定位冲突及移除确认。构建保留对 `/wails/runtime.js` 的引用，实际目录选择和窗口交互需在 Wails 内验证。
