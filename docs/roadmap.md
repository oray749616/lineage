# Lineage 开发路线图

项目按“先稳底座、再做表现、最后补云端”的顺序分阶段推进，确保核心模拟引擎在接入 UI 和后端前就具备 100% 确定性与完整回归保护。

---

## M1 · 引擎与数据底座（已完成）

**目标**：建立无头确定性模拟引擎、数据驱动校验体系与自动化防翻车门禁，全程纯命令行验证。

- [x] **Bun Monorepo 与静态门禁**：`bun install`、`bun run verify`（源码/测试分离 `tsconfig` + ESLint 物理包边界拦截 + 原生 `bun test`）。
- [x] **静态数据包底座（`@lineage/game-data`）**：Zod Schema（物品/食物校验、区域、采集/制造/战斗技能、怪物、掉落表、职业、语言包）、通用注册表工厂 `createGameDataRegistry`、跨表引用/文案/转职 DAG/未实现特性 fail-closed 校验；`packs/core/` 已清空占位模拟数据。
- [x] **无头确定性引擎（`@lineage/engine`）**：
  - 100ms 固定步长与小数时间累计（跨次 `step` 与读档一致）
  - 可序列化 `xoshiro128**` PRNG 与 24h 确定性离线快进
  - `ModifierPipeline` 脏标记缓存与固定装备槽位顺序
  - 背包、采集、制造、简化战斗（自动吃药、复活冷却、击杀容量原子校验）、职业解锁与被动
  - CQRS 契约（`GameCommand` / `UiSnapshot` / 只读冻结 `InventorySnapshot` / `GameEvent`）
  - 统一 `SaveEnvelope`、共享 `EngineStateSchema` 校验、顺序无关规范化校验和与迁移链框架
- [x] **自动化回归套件**：26 项用例覆盖数据完整性、玩法边界、容量上限、24h 采集/战斗在线与离线逐字段一致。

---

## 内容设定接入（M1 → M2 衔接）

**目标**：在正式数据包 `packages/game-data/packs/core/` 中填入游戏真正的核心玩法与数值体系。

- [ ] 确定世界观、核心生活技能、职业树与转职条件、装备与消耗品体系
- [ ] 录入首批正式区域、怪物、掉落表、技能配方与 `zh-CN.json` 中文文案
- [ ] 按需扩展引擎新玩法机制（如状态效果 `APPLY_STATUS`、后台并行系统如耕种/领地、专精池）并同步补齐回归测试
- [ ] （可选）在实体规模增长后接入 `CSV / 表格 -> JSON` 单向数值导入脚本

---

## M2 · 可玩 Web 客户端（规划中）

**目标**：交付可在 PC 与移动端浏览器流畅游玩的单机 Web 版（含后台挂机、离线结算报告、本地多槽位存档与战斗动画视口）。

- [ ] **前端壳子与 Worker 宿主（`apps/web`）**：
  - Vite + React 19 + Tailwind CSS + shadcn/ui + Zustand（严格原子 selector）
  - 独立 Web Worker 宿主驱动 `GameEngine` 单例，节流推送 `UiSnapshot` 并按 `bankVersion` 同步 `InventorySnapshot`
  - 通用 `<SmoothProgressBar />`、离线结算进度条与结构化收益汇总弹窗
  - `i18next` 接入 `locales/zh-CN.json`
- [ ] **本地持久化与存档导入导出**：
  - `StorageAdapter` 抽象 + `IndexedDB` 多槽位存储与本地滚动备份
  - Base64 + Gzip 存档码导出/导入与坏档恢复提示
- [ ] **独立战斗视口（`packages/battle-renderer`）**：
  - 基于 PixiJS v8（或原生 Canvas 2D）的纯事件驱动战斗动画（攻击动作、受击闪白、伤害/治疗飘字、轻量粒子）
  - DOM/CSS 叠层血条与攻击条，切离战斗页自动休眠零 GPU 占用

---

## M3 · Go 云存档与跨端扩展（规划中）

**目标**：接入自建轻量 Go 云存档服务，解决多端游玩冲突并预留桌面/移动端打包能力。

- [ ] **Go 云存档服务（`backend/`）**：
  - `chi` + `sqlc` + `pgx/v5` + PostgreSQL，配合 `backend/api/openapi.yaml` 契约
  - 邮箱验证码/密码登录与 JWT 会话管理
  - `PUT /api/v1/saves/{slotId}` 基于 `revision` 的事务级乐观锁与 `409 Conflict` 摘要返回
  - 写入前自动滚动归档最近 5 份 `save_snapshots` 并支持历史回滚
  - Go 并发乐观锁集成测试 + `Docker Compose` + `Caddy` 一键部署
- [ ] **前端云同步与冲突处理**：
  - `CloudSyncAdapter` 定时/切场景/手动同步
  - 本地 vs 云端摘要对比弹窗（时间戳、总等级、金币、当前动作，支持覆盖/拉取/导出备份）
- [ ] **跨平台适配（按需）**：
  - 桌面端 `Tauri v2`（Steam）与移动端 `Capacitor`（iOS/Android）外壳接入
