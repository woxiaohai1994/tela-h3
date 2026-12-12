# 来源

这三份文件是 MiniMax H3 官方提示词技能，逐字原样放进项目，没有任何改写：

- 仓库：https://github.com/MiniMax-AI/MiniMax-H3
- 路径：`skills/h3-prompt-writing/`
- 拉取提交：`199b7d0e1fd95e7b3eafa8c15eca692534142427`（2026-12-11）
- 文件：`SKILL.md`、`references/base-en.txt`、`references/ref-en.txt`

`prompt_ai.py` 扩写时按模式直接注入这些原文：基础四种（T2VA / I2VA / FL2VA / L2VA）用
`base-en.txt`，全能参考（Ref2VA）用 `ref-en.txt`。文件缺失会直接报错，不会退回到任何手写摘要。

官方仓库根目录暂无 LICENSE 文件，更新这三份文件时请直接从上面的仓库同步，不要手工改字。
