# 工作区引用

[桌面入口](../../main.go) 使用 Wails 单实例机制，再次启动时显示并聚焦主窗口。应用在 `os.UserConfigDir()/Workbench/workbench.db` 中保存工作区。macOS 默认目录为 `~/Library/Application Support/Workbench/`。

## 操作与状态

[WorkspaceService](../../internal/desktop/workspace.go) 通过 [Wails 绑定](../../frontend/bindings/workbench/internal/desktop/index.ts) 提供四个操作。添加和重新定位使用系统目录选择器，取消返回空值，选择失败向调用方返回错误。界面只需传入目标 ID。

| 操作 | 结果与副作用 |
| --- | --- |
| `List()` | 按添加顺序返回 ID、路径、名称和可用性。每次读取重新检查目录，无法打开时保留引用 |
| `Add()` | 新增引用并返回工作区。重复选择相同目录或其符号链接时返回已有工作区 |
| `Relocate(id)` | 更新路径，保留 ID 和位置。目标已被另一工作区引用时拒绝修改 |
| `Remove(id)` | 只删除指定引用。重新添加同一目录生成新 ID，项目文件保持原样 |

[工作区模块](../../internal/workspace/registry.go) 校验绝对路径并解析符号链接，结合真实路径和文件系统身份判断重复。名称取自实际目录的末级名称。写操作串行执行，目录选择和文件系统检查均在数据库事务外进行。

[存储模块](../../internal/store/store.go) 使用单个 SQLite 连接，启用外键，按 `user_version` 在事务中初始化表结构。数据库保存 ID 和唯一的路径。初始化失败或版本不受支持时中止启动并报告数据库路径，不自动重建。

## 验证

在仓库根目录运行 `go test -race ./internal/...`。测试使用临时数据库、目录和模拟选择结果，覆盖并发添加、重启读取、目录失效、取消选择、重定位冲突、移除后文件保留以及数据库事务回滚。系统选择器和窗口聚焦需要在桌面端验证。
