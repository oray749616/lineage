# Lineage 架构设计与技术选型

## 1. 核心架构决策总览

| 维度 | 决策 | 架构影响 |
| --- | --- | --- |
| **权威与联机模式** | 纯单机 + 可选云存档 | 100% 模拟计算在客户端执行，后端仅负责认证、存档同步与快照备份 |
| **运行平台与分发** | Web 优先（PC/移动自适应 + PWA），预留 Steam / App 套壳 | 采用纯静态 SPA 构建（不用 SSR），通过 `StorageAdapter` / `PlatformAdapter` 隔离平台差异 |
| **玩法与数值规模** | 单主线挂机动作 + 少量后台并行系统，常规 RPG 数值范围 | 使用 JS `number`（关键计数/时间以安全整数防漂移），无需大数库 |
| **离线收益结算** | 同源引擎确定性固定步长快进（默认上限 24h） | 引擎完全无头（纯 ES2023）、无 DOM 依赖，可运行于 Web Worker |
| **内容扩展与 Mod** | 数据驱动 + 统一修饰符管线，预留 DLC 命名空间，暂不做开放 Mod 沙箱 | `namespace:type:slug` 命名体系 + Zod 校验 + 脏标记缓存的属性汇总管线 |
| **视觉呈现** | DOM 仪表盘为主 + 战斗页内嵌轻量 PixiJS / Canvas 2D 视口 | 战斗视口纯事件驱动、单向消费，绝不持有真实战斗状态 |
| **云存档与冲突处理** | 乐观锁 + 本地/云端摘要对比弹窗 + Schema 迁移 + 完整性校验和 | 统一存档信封 + `revision` 乐观锁 + 云端每槽位滚动保留历史快照 |
| **多语言（i18n）** | 底层预留，引擎仅输出结构化事件与 ID/Key，先写中文 | 引擎内零硬编码文案，文案集中在独立语言包 |
| **运行时与研发模式** | Bun 工作区 + 全栈 Vibe Coding + 后端视角审阅代码 | 选零魔法、LLM 准确率高、易审阅的主流栈，靠契约与自动化测试门禁兜底 |

---

## 2. 系统分层架构

```mermaid
flowchart TD
    subgraph Client["前端 SPA (Vite + React 19 + TypeScript)"]
        UI["DOM 仪表盘 UI\n(React 19 + Tailwind + shadcn/ui + Zustand)"]
        BattleView["战斗渲染视口\n(packages/battle-renderer: PixiJS v8 / Canvas 2D)\n仅单向消费 CombatEvent"]
        I18n["i18n 渲染层\n(i18next + 语言包)"]

        subgraph Worker["Web Worker（防后台降频 + 离线快进不卡 UI）"]
            Engine["Headless 模拟引擎 (packages/engine)\n100ms 固定步长 + xoshiro128** PRNG + 玩法状态机"]
            ModSys["统一修饰符管线\n(ModifierPipeline + Dirty Flag + 固定槽位顺序)"]
            Registry["只读静态数据注册表\n(packages/game-data: namespace:type:slug)"]
        end

        Storage["存储与平台适配层\n(IndexedDB / 未来 Tauri FS / Capacitor)"]
    end

    subgraph Backend["自建轻量后端 (Go + Docker)"]
        API["Go HTTP API (chi + sqlc + pgx)\nAuth + Save Sync + Snapshots"]
        DB["PostgreSQL\n(users / save_slots / save_snapshots)"]
    end

    UI -- "GameCommand" --> Engine
    Engine -- "节流 UiSnapshot + 按需 InventorySnapshot" --> UI
    Engine -- "结构化 GameEvent[]" --> BattleView
    Engine -- "事件/ID" --> I18n
    I18n --> UI
    Engine <--> ModSys
    Engine --> Registry
    Engine <--> Storage
    Storage -- "HTTPS + Gzip + revision 乐观锁" --> API
    API <--> DB
```

---

## 3. 技术栈选型

### 前端与核心引擎（Bun + TypeScript Monorepo）

| 层级 | 选型 | 理由 |
| --- | --- | --- |
| **运行时与包管理** | `Bun` Workspace + `bun test` + `TypeScript` (strict) | 原生高速包管理与测试运行器，零额外构建适配层，源码与测试分离 `tsconfig` |
| **前端构建与 UI（M2）** | `Vite` + `React 19` + `Tailwind CSS` + `shadcn/ui` | 纯静态产物兼容 Web / Tauri / Capacitor；AI 代码生成一次通过率最高 |
| **复杂列表与交互（M2）** | `@tanstack/react-virtual` + `@dnd-kit` + `lucide-react` | 支撑数百格仓库虚拟滚动、拖拽整理与统一图标体系 |
| **UI 状态桥接（M2）** | `Zustand`（严格原子 selector） | 避免 Context 整树重渲染，与 `UiSnapshot` / `InventorySnapshot` 投影天然契合 |
| **战斗视口渲染（M2）** | `PixiJS v8`（或原生 `Canvas 2D`） | 原生类封装隔离 React 生命周期，仅做挥砍、闪白、飘字与粒子表现 |
| **静态配置校验** | `Zod` | 开发与测试期验证全部实体结构、外键引用、食物字段与未实现特性拦截 |
| **本地持久化（M2）** | `IndexedDB`（`idb` / `Dexie`） | 突破 `localStorage` 5MB 限制，异步写入不阻塞主线程，支持多槽位滚动备份 |
| **国际化（M2）** | `i18next` + `react-i18next` | 支撑中文优先、后期零重构扩展英文与参数化修饰符文案 |
| **未来跨端外壳** | `Tauri v2`（Steam）/ `Capacitor`（iOS/Android） | 直接复用纯静态 Web 产物，仅替换存储与平台适配器 |

### 云存档后端与部署（M3，Go）

| 层级 | 选型 | 理由 |
| --- | --- | --- |
| **语言与路由** | `Go` + `chi` | 单二进制低内存，显式错误处理，AI 生成代码审阅成本最低 |
| **数据库访问** | `PostgreSQL` + `pgx/v5` + `sqlc` | 禁用重型 ORM，所有 SQL 集中在 `queries/*.sql`，事务与乐观锁一目了然 |
| **认证与部署** | JWT（Access/Refresh）+ `Docker Compose` + `Caddy` | 轻量无第三方强绑定，自动 HTTPS，静态资源可由 CDN 或 Caddy 托管 |

---

## 4. 核心机制设计

### 4.1 无头确定性模拟引擎与离线结算

1. **固定步长与小数时间守恒**：
   - 引擎采用固定步长 `TICK_MS = 100`（10Hz），并保留小数余数 `tickAccumulatorMs ∈ [0, TICK_MS)` 随存档持久化，保证高频小步 `step(12.5)` 与批量 `fastForward(100)` 推进完全一致的 Tick 数。
   - M2 接入 **Web Worker** 后，即使浏览器切后台限频，恢复时也只需按真实流逝时长推进同一套 `advance()` 逻辑。
2. **24 小时确定性快进**：
   - 默认离线时长上限 `MAX_OFFLINE_MS = 24h`（864,000 Tick）。快进复⽤完全相同的 `stepOneTick` 逻辑，在线汇总为 `OfflineSummary` 而不缓存数十万条原始事件对象，实测 Bun 下 24h 采集约 100ms、24h 战斗约 350ms。
3. **可序列化确定性 PRNG**：
   - 内置纯 ES2023 `xoshiro128**`（经 `SplitMix32` 播种），4 个 `uint32` 状态完整写入存档，确保同种子下在线与离线状态逐字段一致且任何线上 Bug 可精准复现。
4. **CQRS 与按需库存投影**：
   - 写操作统一经 `engine.dispatch(GameCommand)`，返回即时的 `CommandResult`（含 `events`）。
   - 读操作分为高频轻量的 `UiSnapshot`（含 `bankVersion`）和按版本号变化拉取的只读冻结 `InventorySnapshot`（`bank` + `equipment`），避免每帧拷贝整个仓库。

### 4.2 数据驱动配置与统一修饰符管线

1. **动静分离**：
   - 静态配置位于 `packages/game-data/packs/`，随构建打包为只读 `GameDataRegistry`，**不存入后端数据库**。
   - 动态存档只保存实体 ID、进度与续跑状态；平衡性数值调整无需迁移老存档。
2. **三段式命名与声明式目录**：
   - 统一采用 `namespace:type:slug`（如 `core:item:...`、`core:monster:...`、`core:job:...`），按领域拆分为独立 JSON 文件，文案分离至 `locales/zh-CN.json`。
   - v2 数据包定义种族及转职树、分级战斗技能、采矿/采药与锻造/炼金规则；预留状态、套装、副职认证、任务和商店的结构与引用。
   - 后期实体数量上百后，可引入 `CSV / 表格 -> JSON` 单向同步脚本调优平坦数值曲线，嵌套结构继续在 JSON 中维护。
3. **统一 `ModifierPipeline`（脏标记 + 固定槽位顺序）**：
   - 所有跨系统加成汇总为统一公式：
     $$\text{FinalValue} = \text{clamp}\Big((\text{Base} + \sum \text{Flat}) \times (1 + \sum \text{AddPct}) \times \prod \text{Mult},\ \text{Min},\ \text{Max}\Big)$$
   - 种族、当前职业、已学被动与装备统一汇总；装备/职业变更时标记修饰符缓存为脏。12 个装备位置按 `EquipmentSlotSchema.options` 固定顺序遍历，避免 JSON 键序改变浮点乘区结果。双手武器、连体甲等仅存主槽，附占槽位参与冲突检查。
4. **Fail-Closed 完整性校验**：
   - 加载时检查正值药水效果、跨表引用、重复 ID、文案与职业/任务 DAG。Step 1 只开放已接入运行时的效果；`APPLY_STATUS`、`customHandler`、`modifier.scope`、条件精通等未实现特性仍会拒绝，相关命令返回 `NOT_IMPLEMENTED`。

### 4.3 战斗视口解耦（M2）

```mermaid
sequenceDiagram
    participant W as Web Worker (Engine)
    participant S as Zustand Store
    participant R as React CombatPanel
    participant P as BattleRenderer (PixiJS / Canvas 2D)

    W->>S: UiSnapshot (HP, 攻击进度, 复活倒计时)
    S->>R: 局部刷新 DOM 血条与攻击条
    W->>P: CombatEvent (攻击 / 治疗 / 击杀 / 阵亡)
    P->>P: 播放挥砍、闪白与伤害飘字动画 (60fps)
```

- `BattleRenderer` 仅消费离散 `CombatEvent`，切离战斗页即暂停/销毁渲染循环；血条与攻击条用 DOM/CSS 叠层确保清晰度与多端适配。

### 4.4 存档信封、版本迁移与容量安全

```json
{
  "schemaVersion": 2,
  "gameVersion": "0.1.0",
  "revision": 42,
  "updatedAt": 1765267396000,
  "checksum": "fnv1a64:...",
  "summary": {
    "characterName": "Hero",
    "totalLevel": 120,
    "gold": 54000,
    "activeActionId": "core:action:...",
    "playTimeSec": 84210
  },
  "payload": { "...EngineState..." }
}
```

- **v1 → v2 迁移**：先验证原档校验和，再从注册表恢复当前职业的种族与转职历史。旧伐木 XP 转为采矿 XP；主职 XP 取旧当前职业 XP 与战斗 XP 的较高值，其他独立职业 XP 不作为副职继承。若当前职业等必要 ID 无法解析，拒绝读档，不静默替换。
- **共享 Schema 与规范化校验和**：`GameEngine.fromState`、`serializeSave`、`deserializeSave` 共用 `EngineStateSchema`；校验和基于递归键排序后的规范化 JSON（FNV-1a 64-bit），不受 Go/Postgres `JSONB` 键序重排影响。
- **原子容量安全**：制造、采集、击杀掉落和穿脱装备均先验证安全整数容量，超限时干净停止（`CAPACITY_LIMIT`）且保持可存档、不丢失原料、不记入部分奖励。
- **云端乐观锁与快照（M3）**：`PUT /api/v1/saves/{slotId}` 携带 `expectedRevision`，冲突返回 `409 Conflict` 与云端 `summary` 弹窗二选一；每次覆盖前在同事务将旧档写入 `save_snapshots`（每槽位滚动保留最近 5 份）。

### 4.5 Go 云存档极简数据模型（M3）

- `users (id, email, password_hash, created_at, ...)`
- `save_slots (user_id, slot_id, revision, schema_version, summary_jsonb, payload_gzip, checksum, updated_at)`
- `save_snapshots (id, user_id, slot_id, revision, summary_jsonb, payload_gzip, created_at)`
