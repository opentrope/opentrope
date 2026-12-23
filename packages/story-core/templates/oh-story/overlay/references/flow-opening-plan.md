## OpenTrope Tavern 适配补充（flow-opening-plan）

1. **物理写保护与 38 套长篇题材包**：立项、定设定与出卷纲阶段运行于 `plan` 模式，`正文/` 物理锁定只读，绝不提前生成正文；选流派时从 38 套长篇实证题材包选定主题材包（支持叠加 1 份可选辅题材包），未命中时兜底 `通用长篇.md`。
2. **设定资产格式升级**：
   - 主角与核心角色落盘为标准 CCv3 `设定/主角.card.json` 与 `设定/角色/{名}.card.json`（同步派生可读 `设定/角色/{名}.md`）；
   - 世界观规则、势力与专有名词体系落盘为 `设定/世界观/{主题}.lorebook.json`，提前配置触发关键词、常量开关与 `insertion_order`，让写作与试戏自动召回；
   - 如通过 `opentrope import-card` 导入既有角色卡，自动继承并投影至 `设定/` 与 `追踪/`。
3. **拆文库安全挂载**：原创开书引用 `拆文库/{书名}/tavern/` 时，仅加载脱敏原型 `extensions.opentrope.archetype`；仅在显式同人/续写任务才挂载原书具名卡。
4. **卷纲校验工具**：收卷纲时使用原生工具 `story_outline_view`（`mode: "check", strict: true`）替代 `node outline_view.js --check --strict`。
