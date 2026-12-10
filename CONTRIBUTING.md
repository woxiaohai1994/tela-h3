# 参与 Tela H3 开发

欢迎反馈安装问题、补充实测结果、修正文档或改进代码。第一次参与可以从下面的[新人任务](#新人任务)选一条。

## 提 Issue 或 PR

- 遇到安装、下载、启动或使用问题，用[问题表单](https://github.com/woxiaohai1994/tela-h3/issues/new/choose)说明环境、复现步骤和实际结果。
- 文档勘误、中文提示修正和范围明确的小修，可以直接 Fork 仓库并向 `main` 提交 PR。请写清改了什么、怎么验证，有关联 Issue 时附上链接。
- 涉及模型支持、安装流程、接口或任务调度行为的调整，请先开 Issue 说明使用场景和改动范围，方便讨论后再动手。

## 本地检查

使用 Python 3.11 或 3.12。下面这组检查覆盖队列调度和提示词处理，无需启动工作台或下载模型。改动其他模块时，请运行对应的测试并在 PR 里记录结果。

```bash
python -B -m unittest test_scheduling test_prompt_format
```

## 新人任务

开始前可以在 [Issues](https://github.com/woxiaohai1994/tela-h3/issues) 搜索任务标题。有对应 Issue 时在下面留言认领，否则用任务标题开一个 Issue，简单说明你打算怎么做。

1. **给安装指南补一组仅预览下载清单的命令。** 在 [INSTALL.md](INSTALL.md#下载和网络环境) 的「下载和网络环境」分别加入 FL2VA 和 Ref2VA 的 INT4 `--plan` 示例，说明两条命令对应的用途。验收时运行两条命令，确认都只打印清单，各自列出的主权重与所选模式一致。无需下载模型或运行推理。
2. **给需要释放显存的闲时任务补一个调度测试。** 在 [test_scheduling.py](test_scheduling.py) 覆盖符合闲时阈值、但仍待释放显存的任务。断言它在 `prepared` 为空时不被选中，传入该任务作为 `prepared` 且 GPU 就绪时可以被选中。沿用现有模拟任务，运行 `python -B -m unittest test_scheduling` 验收。无需修改生产代码或连接 GPU。
