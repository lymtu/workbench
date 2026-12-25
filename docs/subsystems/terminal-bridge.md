# 普通终端与桌面连接

[桌面绑定](../../internal/desktop/terminal.go) 通过 [会话管理器](../../internal/workbench/sessions.go) 协调[工作区](workspace.md)和 [PTY](terminal.md)。主窗口注册退出保存监听并调用 `Ready()` 后才能启动终端。

## 会话与标签

- `OpenTerminal(id, target)` 用工作区 ID 和固定标签标识定位会话。首次打开时从工作区读取可用目录和已保存的 Shell，返回运行 ID 和 Shell 文件名。并发或重复打开会复用同一会话，包括已自然退出的会话。重新定位和修改配置只影响新会话。
- 布局仅记录 `terminal:<小写 UUIDv4>` 标签，不含运行 ID、输入或输出。重启应用后按标签创建新 Shell。
- `ResizeTerminal(runID, rows, cols, redraw)` 更新对应运行实例。发生截断时可请求先临时调整一列再恢复，以通知前台程序重绘。程序自行决定如何响应。
- `CloseTerminal(id, target, runID)` 校验三者归属。空闲或已退出时直接清理，忙碌或无法判断时显示原生确认框。取消返回 `false`，停止失败返回错误，二者均保留标签与会话映射。

## 字节流

[流处理器](../../internal/desktop/stream.go) 只接受主窗口的 Wails Stream。每条连接绑定首包指定的运行 ID，后续消息不可切换运行实例。断开连接只结束传输。

| 流名 | 请求 | 响应 |
| --- | --- | --- |
| `terminal-input` | JSON 字段 `runId` 和 `text`，文本按 UTF-8 计最多 16 KiB | 写入成功返回单字节 `1`。断开后不重放未确认输入 |
| `terminal-output` | JSON 字段 `runId` 和 `offset`，偏移为十进制字符串 | 前 8 字节为大端无符号起始偏移，随后为原始输出字节。仅有偏移时表示读到末尾 |

输出首包可从上次消费的位置恢复。后续请求必须携带上一包的实际起始偏移加数据长度。返回偏移大于请求偏移表示缓冲已覆盖早期输出。失效的运行 ID、无效请求及传输错误会结束连接。

## 移除与退出

移除工作区前用 `RemovalTasks(id)` 读取运行清单，确认后用 `Remove(id, runIDs)` 提交。退出时经[退出保存](workspace.md#退出前保存)后检查全部工作区，仍有会话则请求确认。取消时不停止任务。执行前核对目标范围内的运行 ID，清单已变化则拒绝操作。停止期间串行处理启动和移除请求。

同一批次的终端并行停止，每个会话最多等待 5 秒。任一停止失败会返回原因，保留引用和会话映射，可重新尝试。已停止的进程不会自动恢复。全部停止成功才移除工作区引用或放行退出。

## 验证

在允许查询进程的 macOS 环境运行 `go test -race ./internal/desktop ./internal/workbench ./internal/workspace`。测试使用临时工作区和真实 PTY，通过内存流验证消息、回执、重连与过期输入，模拟确认和停止失败。原生对话框和 WebView 传输需另行桌面验证。
