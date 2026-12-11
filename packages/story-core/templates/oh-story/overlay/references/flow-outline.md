## OpenTrope Tavern 适配补充（flow-outline）

1. **卷纲严禁整读（内置 TS `outline-view`）**：出细纲与补纲前使用 `@opentrope/story-core` 的 `outline-view` 工具按 `--chapter N`、`--unit <ID>`、`--contract` 或 `--toc` 精准取段，禁止把整本大卷纲读入上下文。
2. **Tavern 试戏提炼细纲飞轮**：当作者在 `tavern` 模式通过 CoW 分支推演出满意的高张力对手戏或反转时，可直接调用提炼流水线（`distill`）将指定楼层范围整理为符合字段契约的 `大纲/细纲_第XXX章.md`（保留字数目标、单元编号、情节点与章尾钩子）。
3. **细纲点名角色与世界书对齐**：细纲里点名的角色、道具与势力关键词应与 `设定/角色/*.card.json`、`设定/世界观/*.lorebook.json` 及变量树键名保持一致，确保写章前 Variable-to-WorldInfo 预扫描精准命中。
