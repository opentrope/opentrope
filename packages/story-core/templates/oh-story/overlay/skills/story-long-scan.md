## OpenTrope 运行时与 Tavern 适配叠加层（story-long-scan）

- **退役 `browser-cdp` 与双路径采集策略（零外部 `agent-browser` / `9222` 端口）**：
  - OpenTrope 已彻底退役 `browser-cdp` 技能与纯 CDP 采集脚本（`fanqie-rank-scraper.js`、`jjwxc-rank-scraper.js`、`ciweimao-rank-scraper.js`），**严禁调用 `/browser-cdp`、`agent-browser --cdp`、`setup-cdp-chrome.js` 或探测/启动 `9222` 端口**；
  - **零浏览器纯 HTTP 采集与聚合（CLI / TUI / Desktop 通用）**：
    - 起点排行榜显式走纯 HTTP 手机版：`node scripts/qidian-rank-scraper.js --type newsign --mode mobile --outdir {outdir}`（`--type` 可换 `yuepiao`、`hotsales` 等，**严禁传 `--mode cdp` 或 `--type library`**）；
    - 七猫书库新书走纯 HTTP 服务端渲染：`node scripts/qimao-rank-scraper.js --source library --pages 3 --outdir {outdir}`（**严禁走七猫排行榜 CDP 模式**）；
    - 榜单聚合与抽样照常运行：`node scripts/aggregate-rank.js {outdir} --out {outdir}/扫榜聚合.md`；
  - **需登录态或前端 JS 渲染的平台与模式（番茄、晋江、刺猬猫、起点电脑版 / 书库新书、七猫排行榜页）**：
    - **OpenTrope Desktop**（`tools.browser.*` 已附加）：加载内置 `browser` 技能（`@opencode/plugin-browser`），直接使用 `tools.browser.tabs.open` / `wait` / `snapshot` / `evaluate` 驱动内嵌 Chromium（直接复用应用内登录态，零外部浏览器依赖），将读取到的榜单整理为标准 Markdown 写入 `扫榜/{YYYYMMDD}/` 后交 `aggregate-rank.js` 聚合；
    - **无头 CLI / TUI**（返回 `[browser.not_attached]`）：降级使用 `websearch` / Code Mode `fetch()`，或请作者在 OpenTrope Desktop 打开当前会话 / 直接粘贴榜单文字或截图，整理入 `{outdir}` 后交 `aggregate-rank.js` 聚合。
- 扫榜产出的 `扫榜/{YYYYMMDD}/选题决策.md` 直接接入 OpenTrope `plan` 模式立项流程与 `opentrope init` 建书参数（对照 38 套长篇实证题材包、平台与字数带）；
- 扫榜会话与分析过程严格豁免 Tavern 文风预设（`tavern_scope: false`）。
