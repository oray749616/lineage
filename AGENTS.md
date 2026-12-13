## 项目协作与工程约定

工作区使用 **Bun** 作为包管理与测试运行时。Web 客户端通过 Web Worker 运行无头模拟，Go 服务只提供可选云存档，不参与战斗或收益结算。项目文档统一在 Notion 维护，见[架构设计与技术选型](https://app.notion.com/p/435bbd3add1a818c921cc9babfccc8f3)与[开发路线图](https://app.notion.com/p/435bbd3add1a814381afe24202b77dc8)。

## 工作区与依赖方向

| 路径 | 职责与边界 |
| --- | --- |
| `packages/game-data` | 声明式 JSON 数据包、Zod Schema、静态注册表工厂和独立语言包。不依赖引擎、UI 或 Bun/Node 运行时。 |
| `packages/engine` | 依赖 `game-data` 的纯 TypeScript（ES2023）无头模拟引擎、存档编解码与测试。不依赖任何平台层。 |
| `apps/web` | React 19、Vite、Tailwind、HeroUI v3、Phosphor Icons、Zustand；Web Worker 宿主、IndexedDB 和只读 UI 投影。只从各包公开入口导入。 |
| `packages/battle-renderer` | PixiJS v8 / Canvas 2D 战斗表现，仅单向消费事件，不持有权威战斗状态。 |
| `backend/` | Go、`chi`、`sqlc`、`pgx`、PostgreSQL。认证与乐观锁云存档，不复制游戏规则，不引入 GORM。 |

## 引擎、数据与存档约定

- **CQRS 契约隔离**：`GameCommand` 是唯一写入入口（`engine.dispatch(command)`）；UI 只读访问节流的 `UiSnapshot`、按 `bankVersion` 更新的 `InventorySnapshot`（`engine.getInventorySnapshot()`）、按需同步的 `CharacterSnapshot` 和 `QuestSnapshot`、操作预览及结构化 `GameEvent[]`。禁止把可变引擎对象放进 UI Store，禁止 UI 读取 `exportState()` 做展示，禁止在 UI 重算判定、等级或伤害。
- **确定性与时间步进**：`TICK_MS = 100`。宿主注入经过时间，引擎必须保留小数余数（`tickAccumulatorMs ∈ [0, TICK_MS)`）并随存档持久化；源码（`packages/engine/src/`）严禁调用 `Date.now()`、`Math.random()` 或引用 DOM、React、PixiJS、Bun/Node 内置模块及平台计时/存储 API。所有模拟随机走可序列化的 `DeterministicRng`。同初始状态、同配置、同命令时序下，逐次 `step` 与 `fastForward` 必须得到完全一致的状态；默认离线上限 24 小时。
- **动静分离与配置规范**：静态定义放 `packages/game-data/packs/`，统一使用可读三段式 `namespace:type:slug` ID（禁用自增数字 ID）。`packs/core/` 仅存放正式游戏数据，不混入测试占位数据（测试统一在 `tests/` 内通过 `createGameDataRegistry` 构造独立夹具）。动态存档只存 ID、进度与续跑状态，不复制静态定义；改删既有 ID 或存档结构时必须补 Schema 迁移与旧档回归测试。
- **声明式数据与 fail-closed 校验**：通过 Zod 与完整性测试检查 JSON、重复 ID、跨表引用、文案完备性、食物正治疗量与转职 DAG。JSON 禁止放脚本、公式字符串或 `eval`；`APPLY_STATUS` 校验状态引用并拒绝开关类状态。未实现的特性（如 `customHandler`、`modifier.scope`）一律拒绝，待引擎实现并配齐测试后再放开。
- **统一修饰符与稳定顺序**：跨系统属性加成统一走 `ModifierPipeline`（脏标记缓存），不跨系统直接修改对方状态。装备修饰符必须按固定槽位顺序（`EquipmentSlotSchema.options`）汇总，避免 JSON 键序差异导致浮点乘区漂移。
- **容量安全与存档一致性**：制造、采集、击杀掉落与穿脱装备在修改库存/金币前必须先校验安全整数容量，溢出时干净停止（`CAPACITY_LIMIT`）且不扣原料、不发部分奖励、不破坏可存档性。`GameEngine.fromState`、`serializeSave` 与 `deserializeSave` 共用同一份 `EngineStateSchema` 校验，校验和基于键序无关的规范化 JSON。
- **引擎零硬编码文案与示例 ID**：引擎只输出 ID、事件类型与结构化参数，不硬编码玩家可见文案，也不硬编码具体模拟数据 ID（如初始职业或技能 ID）。

## 前端 React 与战斗视口约定

- 所有视觉与交互设计遵循 [DESIGN.md](./DESIGN.md)。
- 禁止不带 selector 的 `useGameStore()`；必须使用原始值 selector 或 `useShallow`，把高频数值订阅下沉到独立叶子组件。
- 禁止在 React `useEffect` 中启动游戏主循环或游戏计时器；主循环由独立于组件生命周期的 Web Worker 单例驱动。
- 高频进度条统一复用 `<SmoothProgressBar />`（CSS `transform: scaleX(...)` 与过渡，按需用 `ref`），禁止整页随进度重渲染。
- PixiJS 仅消费 `CombatEvent` 播放动效；血条与攻击条用 DOM/CSS 叠层，数值完全来自引擎快照。

## Go 云存档后端约定

- 坚持零魔法 Go（`chi` + `sqlc` + `pgx`），禁止引入 GORM；业务 SQL 集中在 `backend/internal/db/queries/*.sql`。
- 云存档写入必须使用 `revision` 原子乐观锁；冲突返回 `409 Conflict` 与云端摘要，不静默覆盖。旧版本写入 `save_snapshots` 与覆盖更新放在同一事务中。

## 审阅锚点与验收门禁

- **重点审阅锚点**：[packages/engine/src/contracts.ts](./packages/engine/src/contracts.ts)、[packages/game-data/schemas/](./packages/game-data/schemas)、核心规则及对应回归测试；接入后端后增加 `backend/api/openapi.yaml` 与 `backend/internal/db/queries/*.sql`。修改契约时在交付说明中列清影响、兼容性与验证结果。
- **规则与内容测试**：修改游戏规则时补充可复查的输入、预期输出和边界用例（如耗尽材料、容量上限、复活冷却、读档一致）；新增数据内容后必须通过引用与文案校验。
- **强制验收命令**：交付前在仓库根目录运行 `bun run verify`（`typecheck` + `eslint --max-warnings 0` + `bun test`）全部通过。禁止通过放宽规则、缩小检查范围或跳过失败用例让检查变绿；未跑通时如实报告原因。
- **提交规范（Commit Message）**：采用 Conventional Commits 标题，且**必须包含 Body**，简明列出核心改动模块、契约/兼容性影响与验证命令结果，禁止仅写单行标题提交。
