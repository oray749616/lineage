# Lineage 架构设计与技术选型

## 1. 核心架构决策总览

| 维度 | 决策 | 架构影响 |
| --- | --- | --- |
| **权威与联机模式** | 纯单机 + 可选云存档 | 100% 模拟计算在客户端执行，后端仅负责认证、存档同步与快照备份 |
| **运行平台与分发** | Web 优先（PC/移动自适应 + PWA），预留 Steam / App 套壳 | 采用纯静态 SPA 构建（不用 SSR），通过 `StorageAdapter` / `PlatformAdapter` 隔离平台差异 |
| **玩法与数值规模** | 单主线挂机动作 + 少量后台并行系统，常规 RPG 数值范围 | 使用 JS `number`（关键计数/时间以安全整数防漂移），无需大数库 |
| **离线收益结算** | 同源引擎确定性固定步长快进（默认上限 24h） | 引擎完全无头（纯 ES2023）、无 DOM 依赖，可运行于 Web Worker |
| **内容扩展与 Mod** | 数据驱动 + 统一修饰符管线，预留 DLC 命名空间，暂不做开放 Mod 沙箱 | `namespace:type:slug` 命名体系 + Zod 校验 + 脏标记缓存的属性汇总管线 |
| **场景与交互（规划）** | 常驻俯视场景 + React HUD 与独立窗口 | 主线用 DOM/CSS 验证玩法，美术分支复用相同的交互逻辑与只读数据 |
| **云存档与冲突处理** | 乐观锁 + 本地/云端摘要对比弹窗 + Schema 迁移 + 完整性校验和 | 统一存档信封 + `revision` 乐观锁 + 云端每槽位滚动保留历史快照 |
| **多语言（i18n）** | 底层预留，引擎仅输出结构化事件与 ID/Key，先写中文 | 引擎内零硬编码文案，文案集中在独立语言包 |
| **运行时与研发模式** | Bun 工作区 + 全栈 Vibe Coding + 后端视角审阅代码 | 选零魔法、LLM 准确率高、易审阅的主流栈，靠契约与自动化测试门禁兜底 |

---

## 2. 系统分层架构

```mermaid
flowchart TD
    subgraph Client["前端 SPA (Vite + React 19 + TypeScript)"]
        UI["React + Zustand\n场景交互、HUD 与独立窗口（M2.5 起）"]
        Scene["场景绘制（规划）\n主线 DOM / CSS 或 V1 像素场景"]
        BattleView["战斗动效（V1）\npackages/battle-renderer"]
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

    UI -- "GameCommand / 只读操作预览" --> Engine
    Engine -- "节流 UI 增量 + 按需只读投影" --> UI
    UI -- "只读场景数据" --> Scene
    Engine -- "GameEvent[] 中的 CombatEvent" --> BattleView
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
| **前端构建与 UI（M2）** | `Vite` + `React 19` + `Tailwind CSS` + `HeroUI v3` | 纯静态产物兼容 Web / Tauri / Capacitor；AI 代码生成一次通过率最高 |
| **复杂列表与交互（M2）** | `@tanstack/react-virtual` + `@dnd-kit` + `@phosphor-icons/react` | 支撑数百格仓库虚拟滚动、拖拽整理与统一图标体系 |
| **UI 状态桥接（M2）** | `Zustand`（严格原子 selector） | 避免 Context 整树重渲染，与 `UiSnapshot` / `InventorySnapshot` 投影天然契合 |
| **场景与战斗表现（V1）** | `PixiJS v8` 或原生 `Canvas 2D` | 在美术分支验证像素场景和事件驱动的战斗动画，渲染帧率不影响模拟 |
| **静态配置校验** | `Zod` | 开发与测试期验证全部实体结构、外键引用、食物字段与未实现特性拦截 |
| **本地持久化（M2）** | 原生 `IndexedDB` + Web Locks | 按槽位原子更新，拒绝旧会话写入并保留最近 5 份备份 |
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
   - 默认离线时长上限 `MAX_OFFLINE_MS = 24h`（864,000 Tick）。快进复用完全相同的 `stepOneTick` 逻辑，在线汇总为 `OfflineSummary` 而不缓存数十万条原始事件对象。24h 回归覆盖采集和含技能、状态、补给、任务的连续战斗。
3. **可序列化确定性 PRNG**：
   - 内置纯 ES2023 `xoshiro128**`（经 `SplitMix32` 播种），4 个 `uint32` 状态完整写入存档，确保同种子下在线与离线状态逐字段一致且任何线上 Bug 可精准复现。
4. **CQRS 与按需投影**
   - 写操作统一经 `engine.dispatch(GameCommand)`，返回即时的 `CommandResult`（含 `events`）。
   - 采集、制造、穿脱装备、技能研习、晋升、购买、接取及交付任务共享操作预检。界面按当前列表批量请求 `PREVIEW_ACTIONS`，引擎通过 `getActionAvailability` 返回可用性和缺少的条件。预览不改变时间、状态或随机数，执行命令时重新校验。
   - 引擎的 `getUiSnapshot()` 始终返回完整投影。Worker 在会话初始化时发送全量数据，后续只在变化时附带六维、衍生属性和生活技能。Zustand 合并增量后向页面提供完整视图。
   - `InventorySnapshot` 按 `bankVersion` 更新，包含装备、库存、当前可用的灵魂弹及生命药水候选。角色与任务配置分别通过只读的 `CharacterSnapshot`、`QuestSnapshot` 同步。
   - Worker 收到命令后先推进已流逝时间，发送缓冲中的 Tick 事件和命令前快照，再发送命令结果。提前发送事件不改变下一次定时推送的时间。
5. **模块分工与缓存**
   - `core/engine.ts` 持有唯一动态状态，负责时间推进与命令分发。职业、技能、装备与商店各自维护校验和结算。战斗循环、属性、选招、技能效果、补给、击杀奖励位于 `systems/combat/`。读档引用校验和只读投影分别位于 `persistence/validation.ts` 和 `projections/snapshots.ts`。
   - 怪物基础属性按静态定义复用，遭遇中的状态 ID 或层数变化时重算。活跃任务按目标类型及目标实体建立索引，接取、放弃或交付后重建。缓存不写入存档。

### 4.2 数据驱动配置与统一修饰符管线

1. **动静分离**：
   - 静态配置位于 `packages/game-data/packs/`，随构建打包为只读 `GameDataRegistry`，**不存入后端数据库**。
   - 动态存档只保存实体 ID、进度与续跑状态；平衡性数值调整无需迁移老存档。
2. **三段式命名与声明式目录**：
   - 统一采用 `namespace:type:slug`（如 `core:item:...`、`core:monster:...`、`core:job:...`），按领域拆分为独立 JSON 文件，文案分离至 `locales/zh-CN.json`。
   - 正式 `core` 数据包含种族及转职树、分级技能、生活动作、状态、套装、副职认证、商店与任务。
   - 后期实体数量上百后，可引入 `CSV / 表格 -> JSON` 单向同步脚本调优平坦数值曲线，嵌套结构继续在 JSON 中维护。
3. **统一 `ModifierPipeline`（脏标记 + 固定槽位顺序）**：
   - 所有跨系统加成汇总为统一公式：
     $$\text{FinalValue} = \text{clamp}\Big((\text{Base} + \sum \text{Flat}) \times (1 + \sum \text{AddPct}) \times \prod \text{Mult},\ \text{Min},\ \text{Max}\Big)$$
   - 先汇总六维，再由最终六维和等级推导血蓝、恢复、物魔攻防、速度、暴击和命中闪避；最后叠加各衍生属性修饰符。异常命中另以防守方 `CON` / `MEN` 与对应抗性判定，非零的敌方减益命中率钳制在 10%～90%。
   - 汇总顺序为种族、当前职业、已学被动、12 槽装备、整套与选配盾牌、跨槽永久认证、动态状态。装备按 `EquipmentSlotSchema.options` 遍历，其他具 ID 的同类来源按 ID 稳定排序。武器类型、胸腿材质与实际副手盾牌可作为条件；双手武器和连体甲仅存主槽。
4. **职业、技能与战斗**：
   - 主职达到 75 级可新增最多三个 40 级副职，允许跨种族；各槽保存独立经验、SP、技能和开关，65/70/75 级认证跨槽生效。技能沿晋升链逐级学习，扣 SP 与配置的金币。
   - 技能栏按顺序重查冷却、血蓝、武器与控制；配置栏之外只允许符合条件的无消耗基础攻击回退，再使用内置普攻（攻击事件的 `skillId` 为空字符串）。读条按当前可选技能和施法速度计算，既有行动进度延续，不新增待施法存档字段。匹配武器品级的蛋弹消耗以本次攻击/施法为单位。
   - 状态驱动持续伤害/恢复、同组替换、叠层和持续耗蓝。眩晕与睡眠暂停出手，受击可惊醒；沉默阻止法术，束缚不妨碍原地攻击但禁止在当前遭遇中切换目标。自然恢复使用持久化余数，脱战更快；独立自动补给与药水冷却同走固定 Tick。阵亡最多扣除本级经验跨度的 4%，不降级，清理临时状态并停战回满。
5. **商店、工作与任务**：
   - 商店以捆为单位售卖，按商品条件解锁；制造逐轮验证原料与金币。任务记录击杀、采集次数、制造数量和当前持有量；交付在验证扣除与奖励总容量后一次提交，在线和离线进度共用同一套逻辑。
6. **Fail-Closed 完整性校验**：
   - 保留跨表引用、重复 ID、文案和职业/任务 DAG 检查。`customHandler` 与 `modifier.scope` 仍无条件拒绝；被动和即时开关不接受施法消耗、读条、冷却或武器门槛，无装备的怪物也不能配置武器限定技能。

### 4.3 场景交互与表现分离

当前 Web 客户端通过 Tab 切换玩法页面。按[开发路线图](./roadmap.md)，M2.5～M2.8 将交互逐步迁入常驻场景与独立窗口。V1 可以用同一组场景数据和操作流程独立试验美术表现。

| 职责 | 归属与边界 |
| --- | --- |
| 地图与服务定义 | `game-data` 声明场景、道路和出入口、逻辑坐标、NPC 及其可提供的服务，校验实体引用和文案。场景坐标独立于贴图尺寸。 |
| 位置与规则 | `engine` 管理角色所在地、移动和活动状态。位置变更走 `GameCommand`，新增存档字段时提供迁移和旧档回归。 |
| 输入与窗口 | `apps/web` 将点击或触摸转换为场景目标，复用命令和只读预览。窗口位置、焦点和层级由前端管理。开关窗口不改变 Worker 的模拟进度。 |
| 场景绘制 | 主线用文字、图标和基础图形标出角色和交互点。美术分支按相同实体 ID 和逻辑坐标绘制像素场景。贴图、动画帧与窗口布局均不进入引擎存档。 |

以技能升级为例，玩家可随时打开技能窗口查看条件、定位导师。点击导师后，角色自动前往交互点。引擎在预览和执行时都检查当前地点、交互范围、导师可教授的技能和角色条件。即使预览后角色离开，执行时也能拒绝过期操作，保留 SP 和金币。

```mermaid
sequenceDiagram
    participant W as Web Worker (Engine)
    participant S as Zustand Store
    participant R as React HUD
    participant P as BattleRenderer (PixiJS / Canvas 2D)

    W->>S: UiSnapshot (HP, 攻击进度, 复活倒计时)
    S->>R: 局部刷新 DOM 血条与攻击条
    W->>P: CombatEvent (攻击 / 治疗 / 击杀 / 阵亡)
    P->>P: 播放挥砍、闪白与伤害飘字动画 (60fps)
```

- `BattleRenderer` 仅消费离散 `CombatEvent`。血条与攻击条用 DOM/CSS 叠层，数值来自快照。场景不可见时暂停绘制，恢复后按最新快照显示。
- 首版野外战斗沿用现有引擎结算。战斗动画中的接近、挥击和回位只表达已发生的事件，动画时长和画面中的距离不改变攻击间隔或离线收益。

### 4.4 存档信封、版本迁移与容量安全

```json
{
  "schemaVersion": 4,
  "contentVersion": "0.3.0",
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
- **v2 → v3 经验换算**：旧版的 0.25 经验对应新版的 1 点。击杀、任务、生活技能奖励与累计升级门槛均为原值的 4 倍，阵亡扣除也保留原来的取整顺序。读档时一次性换算所有职业槽位和生活技能的经验。正式数据可精确换算，自定义旧档若有不足一个新经验点的余数则向下取整，超出安全整数范围则拒绝载入。
- **v3 → v4 迁移任务进度**时，每个任务目标都需要在本任务内唯一的 `namespace:objective:slug` ID。已发布目标的 `legacyIndex` 固定为 v2/v3 发布时的下标，重排数据时随目标一起移动。旧档按该下标转换为 ID 与进度的映射，映射不完整则拒绝载入。界面仍按当前目标顺序读取 `QuestSnapshot.progress` 数组。
- **存档结构迁移**由 `schemaVersion` 驱动，`gameVersion` 记录客户端发行版本，`contentVersion` 取自当前数据包的 `manifest.version`。版本不同的兼容数据包可直接读档，目标数量下调会钳制进度，持有型目标按实际库存重算。改删既有 ID 或变更目标语义仍需显式迁移。
- 首次读取尚无 IndexedDB 记录的槽位时，**本地存储适配器**导入 `lineage:save:v2:<slotId>`。原始数据保留到用户确认清档。Worker 校验后才能进入游戏。Web Locks 可用时每个槽位只允许一个页面持锁。每次保存或删除都在同一 IndexedDB 事务中检查角色代次与已提交的修订号，冲突时停止写入。重建角色会使用新代次。
- **写入失败时**保留内存进度并提示重试。存储不可用、会话错误及并发冲突提供重新载入入口。读档校验失败时可选择最近 5 份备份之一，恢复也须校验并生成更高修订号。确认清档将删除当前角色和本地备份。
- **共享 Schema 与规范化校验和**：`GameEngine.fromState`、`serializeSave`、`deserializeSave` 共用 `EngineStateSchema`；校验和基于递归键排序后的规范化 JSON（FNV-1a 64-bit），不受 Go/Postgres `JSONB` 键序重排影响。
- **原子容量安全**：制造、采集、击杀奖励、穿脱装备、购买和任务交付均先验证安全整数容量；超限返回或停止于 `CAPACITY_LIMIT`，不扣原料/款项、不发部分奖励，且仍可存档。
- **云端乐观锁与快照（M3）**：`PUT /api/v1/saves/{slotId}` 携带 `expectedRevision`，冲突返回 `409 Conflict` 与云端 `summary` 弹窗二选一；每次覆盖前在同事务将旧档写入 `save_snapshots`（每槽位滚动保留最近 5 份）。

### 4.5 Go 云存档极简数据模型（M3）

- `users (id, email, password_hash, created_at, ...)`
- `save_slots (user_id, slot_id, revision, schema_version, summary_jsonb, payload_gzip, checksum, updated_at)`
- `save_snapshots (id, user_id, slot_id, revision, summary_jsonb, payload_gzip, created_at)`
