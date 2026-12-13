# Lineage

Lineage 是一款 Web 优先的单机挂机增量 RPG。工作区使用 **Bun** 管理依赖与测试，核心模拟以纯 TypeScript 无头引擎运行在客户端，后续自建 Go 服务仅提供可选云存档。

游戏计划采用俯视角半放置玩法。主线先用简易场景实现独立窗口、城镇 NPC 交互与野外挂机，美术分支并行探索手绘地图和像素场景。

## 快速开始

环境要求：**Bun**（已验证版本 `1.4.4`）。

```sh
bun install
bun run verify
```

| 命令 | 用途 |
| --- | --- |
| `bun run dev` | 启动 Web 客户端 |
| `bun run verify` | 依次执行类型检查、ESLint 和全部测试 |
| `bun run typecheck` | 对各工作区包执行严格 TypeScript 类型检查（源码与测试分离） |
| `bun run lint` | 执行 ESLint 代码质量与物理包边界检查 |
| `bun test` | 使用 Bun 原生测试运行器执行全部测试 |
| `bun test --watch` | 监听模式下运行测试 |

## 桌面窗口

建角或读档后，点击左上角角色状态查看总览。右下角的挂机窗口提供战斗、采集、制造和商店入口。鼠标悬停在功能图标上可查看快捷键。

右上角显示追踪目标和当前活动。点击任务栏可打开任务窗口，选择要追踪的任务。追踪选择只在本次游戏中生效。暂停会停止当前活动，未完成的这一轮会重置，已获得的收益和任务进度保留。地图和回城暂未开放。

| 快捷键 | 打开的窗口 |
| --- | --- |
| `C` / `I` | 角色信息 / 背包 |
| `K` / `Q` | 技能与转职 / 任务 |
| `A` / `G` / `F` / `S` | 挂机 / 采集 / 制造 / 商店 |
| `O` / `P` | 总览 / 设置 |

拖动标题栏可移动窗口。点击窗口或再次按对应快捷键可将它置顶。焦点在窗口本身时也能用方向键移动。按一次 `Esc` 只关闭最上层窗口，当前活动会继续。

## 目录结构

```text
lineage/
├── AGENTS.md                 # 工程边界、AI 协作约定与验收规范
├── apps/web/                 # React 客户端、Worker 宿主与 IndexedDB 存档
├── package.json              # Bun 工作区配置与根级脚本
├── bun.lock                  # Bun 依赖锁文件
├── tsconfig.base.json
├── eslint.config.mjs
└── packages/
    ├── game-data/
    │   ├── schemas/          # Zod 静态数据 Schema
    │   ├── packs/core/       # 游戏数据目录
    │   ├── src/              # 注册表工厂与跨表/文案完整性校验
    │   └── tests/
    └── engine/
        ├── src/
        │   ├── contracts.ts  # GameCommand / UiSnapshot / InventorySnapshot / GameEvent 契约
        │   ├── core/         # GameEngine 主循环、确定性 PRNG 与经验等级曲线
        │   ├── modifiers/    # 脏标记缓存的统一修饰符汇总管线
        │   ├── persistence/  # 共享状态 Schema、规范化校验和与存档编解码
        │   ├── projections/  # 只读 UI、背包、角色与任务快照
        │   ├── systems/      # 战斗、职业、装备、商店、任务与生产规则
        │   └── index.ts      # 引擎公开导出入口
        └── tests/            # 独立测试夹具与回归/24h 离线一致性测试
```

## 文档导航

项目文档统一在 [Notion 项目主页](https://app.notion.com/p/435bbd3add1a81ae96f4f40106c7801a) 维护，访问需要相应权限。

- [架构设计与技术选型](https://app.notion.com/p/435bbd3add1a818c921cc9babfccc8f3)
- [开发路线图](https://app.notion.com/p/435bbd3add1a814381afe24202b77dc8)
- **协作与工程约定**：[AGENTS.md](./AGENTS.md)
