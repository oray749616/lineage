# Lineage

Web 优先的单机半放置 RPG。工作区使用 Bun 管理依赖和运行测试。

## 项目资料与跨会话协作

接续 `LIN-2` 这类任务时，可按编号在 [Linear](https://linear.app/lineage-revelation/project/lineage-m25-常驻场景与独立窗口-143f5bffbfbd) 查看验收条件、依赖和进度，结合工作区改动和最近提交判断从哪里继续。

- 按需查阅 [Notion 项目主页](https://app.notion.com/p/435bbd3add1a81ae96f4f40106c7801a)、[技术架构](https://app.notion.com/p/435bbd3add1a818c921cc9babfccc8f3)和[开发路线图](https://app.notion.com/p/435bbd3add1a814381afe24202b77dc8)。
- 界面设计参考 [DESIGN.md](./DESIGN.md) 和 [tldraw 交互原型](https://www.tldraw.com/f/qIeCdR99c9i80HeAZFPLq)。

## 架构边界

- `game-data` 管理声明式静态数据与文案，`engine` 负责游戏规则与结算。客户端在 Web Worker 中运行纯 TypeScript 无头模拟，主循环独立于界面生命周期。
- 游戏状态只通过 `GameCommand` 修改。界面和渲染层使用只读快照、操作预览与事件，避免重复计算游戏规则或因高频更新触发整页渲染。
- Go 后端仅负责认证和可选云存档，存档冲突时不得静默覆盖。

## 正确性与验证

- 宿主提供经过时间，引擎保留时间余数和可恢复的随机状态。同一初始状态、配置和命令时序下，在线逐步模拟与离线快进结果应一致。
- 存档只保存实体 ID、进度与续跑状态。变更存档结构或改删已有 ID 时，提供迁移和旧档回归测试。
- 结算前校验容量。资源扣除与奖励发放保持原子性，失败后仍可存档。
- 游戏规则变更覆盖关键边界，数据变更校验引用与文案，拒绝引擎尚未支持的配置。
- 按改动范围验证。代码或游戏数据交付前在仓库根目录运行 `bun run verify`，不放宽检查或跳过失败用例。纯文档改动核对内容和相关链接即可。
