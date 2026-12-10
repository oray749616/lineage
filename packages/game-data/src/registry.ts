import manifestJson from '../packs/core/manifest.json';
import itemsJson from '../packs/core/items/items.json';
import zonesJson from '../packs/core/zones/zones.json';
import gatheringJson from '../packs/core/skills/gathering.json';
import craftingJson from '../packs/core/skills/crafting.json';
import combatSkillsJson from '../packs/core/skills/combat_skills.json';
import racesJson from '../packs/core/races/races.json';
import armorSetsJson from '../packs/core/armor-sets/armor_sets.json';
import statusesJson from '../packs/core/statuses/statuses.json';
import certificationsJson from '../packs/core/jobs/certifications.json';
import questsJson from '../packs/core/quests/quests.json';
import shopsJson from '../packs/core/shops/shops.json';
import monstersJson from '../packs/core/monsters/monsters.json';
import dropTablesJson from '../packs/core/drop-tables/drop_tables.json';
import jobsJson from '../packs/core/jobs/jobs.json';
import zhCN from '../packs/core/locales/zh-CN.json';
import { SkillIdSchema } from '../schemas/common.schema';
import type { ModifierEntry, ModifierStat, UnlockCondition } from '../schemas/common.schema';
import { ItemSchema, type Item } from '../schemas/item.schema';
import { ZoneSchema, type Zone } from '../schemas/zone.schema';
import { CombatSkillSchema, CraftingRecipeSchema, GatheringActionSchema } from '../schemas/skill.schema';
import type { CombatSkill, CraftingRecipe, GatheringAction } from '../schemas/skill.schema';
import { MonsterSchema, type Monster } from '../schemas/monster.schema';
import { DropTableSchema, type DropTable } from '../schemas/drop-table.schema';
import { JobSchema, SubclassCertificationSchema, type Job, type SubclassCertification } from '../schemas/job.schema';
import { RaceSchema, type Race } from '../schemas/race.schema';
import { ArmorSetSchema, type ArmorSet } from '../schemas/armor-set.schema';
import { StatusEffectSchema, type StatusEffect } from '../schemas/status.schema';
import { QuestSchema, type Quest } from '../schemas/quest.schema';
import { ShopSchema, type Shop } from '../schemas/shop.schema';
import { LocalePackSchema, type LocalePack } from '../schemas/locale.schema';
import { PackManifestSchema } from '../schemas/manifest.schema';

/** 静态游戏数据只读注册表，由引擎在无头模拟期间按 ID O(1) 查询。 */
export interface GameDataRegistry {
  readonly items: ReadonlyMap<string, Item>;
  readonly zones: ReadonlyMap<string, Zone>;
  readonly gatheringActions: ReadonlyMap<string, GatheringAction>;
  readonly craftingRecipes: ReadonlyMap<string, CraftingRecipe>;
  readonly combatSkills: ReadonlyMap<string, CombatSkill>;
  readonly monsters: ReadonlyMap<string, Monster>;
  readonly dropTables: ReadonlyMap<string, DropTable>;
  readonly jobs: ReadonlyMap<string, Job>;
  readonly races: ReadonlyMap<string, Race>;
  readonly armorSets: ReadonlyMap<string, ArmorSet>;
  readonly statuses: ReadonlyMap<string, StatusEffect>;
  readonly subclassCertifications: ReadonlyMap<string, SubclassCertification>;
  readonly quests: ReadonlyMap<string, Quest>;
  readonly shops: ReadonlyMap<string, Shop>;
}

/** 原始未校验数据包结构，用于从 JSON 或测试夹具构建注册表。 */
export interface RawGameDataPack {
  readonly manifest: unknown;
  readonly items: unknown;
  readonly zones: unknown;
  readonly gatheringActions: unknown;
  readonly craftingRecipes: unknown;
  readonly combatSkills: unknown;
  readonly monsters: unknown;
  readonly dropTables: unknown;
  readonly jobs: unknown;
  readonly races: unknown;
  readonly armorSets: unknown;
  readonly statuses: unknown;
  readonly subclassCertifications: unknown;
  readonly quests: unknown;
  readonly shops: unknown;
  readonly locales: unknown;
}

/**
 * 解析并构建只读 GameDataRegistry：
 * 1. 按各实体 Zod Schema 校验结构；
 * 2. 校验 ID 遵循 `${manifest.namespace}:${kind}:...` 且全局唯一；
 * 3. 执行完整跨表引用、DAG 环检测、文案完备性与 fail-closed 门禁校验，失败直接抛错。
 */
export function createGameDataRegistry(
  pack: RawGameDataPack,
): { registry: GameDataRegistry; locales: LocalePack } {
  const manifest = PackManifestSchema.parse(pack.manifest);
  const seen = new Set<string>();
  function index<T extends { id: string }>(kind: string, entries: readonly T[]): ReadonlyMap<string, T> {
    return new Map(entries.map((entry) => {
      if (!entry.id.startsWith(`${manifest.namespace}:${kind}:`)) throw new Error(`Wrong namespace or kind for ${entry.id}`);
      if (seen.has(entry.id)) throw new Error(`Duplicate data ID: ${entry.id}`);
      seen.add(entry.id);
      return [entry.id, entry];
    }));
  }
  const registry: GameDataRegistry = {
    items: index('item', ItemSchema.array().parse(pack.items)),
    zones: index('zone', ZoneSchema.array().parse(pack.zones)),
    gatheringActions: index('action', GatheringActionSchema.array().parse(pack.gatheringActions)),
    craftingRecipes: index('recipe', CraftingRecipeSchema.array().parse(pack.craftingRecipes)),
    combatSkills: index('cskill', CombatSkillSchema.array().parse(pack.combatSkills)),
    monsters: index('monster', MonsterSchema.array().parse(pack.monsters)),
    dropTables: index('drop', DropTableSchema.array().parse(pack.dropTables)),
    jobs: index('job', JobSchema.array().parse(pack.jobs)),
    races: index('race', RaceSchema.array().parse(pack.races)),
    armorSets: index('set', ArmorSetSchema.array().parse(pack.armorSets)),
    statuses: index('status', StatusEffectSchema.array().parse(pack.statuses)),
    subclassCertifications: index('cert', SubclassCertificationSchema.array().parse(pack.subclassCertifications)),
    quests: index('quest', QuestSchema.array().parse(pack.quests)),
    shops: index('shop', ShopSchema.array().parse(pack.shops)),
  };
  const locales = LocalePackSchema.parse(pack.locales);
  const { errors } = validateGameDataIntegrity(registry, locales);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return { registry, locales };
}

/** 加载内置正式数据包（packages/game-data/packs/core/）。 */
export function loadCoreGameData(): { registry: GameDataRegistry; locales: LocalePack } {
  return createGameDataRegistry({
    manifest: manifestJson,
    items: itemsJson,
    zones: zonesJson,
    gatheringActions: gatheringJson,
    craftingRecipes: craftingJson,
    combatSkills: combatSkillsJson,
    races: racesJson,
    armorSets: armorSetsJson,
    statuses: statusesJson,
    subclassCertifications: certificationsJson,
    quests: questsJson,
    shops: shopsJson,
    monsters: monstersJson,
    dropTables: dropTablesJson,
    jobs: jobsJson,
    locales: zhCN,
  });
}

/** 基于三色 DFS（visiting / visited）检测有向依赖图中的环（用于职业树与任务前置链）。 */
function checkCycles<T>(entries: ReadonlyMap<string, T>, dependencies: (entry: T) => readonly string[], report: (id: string) => void): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    if (visiting.has(id)) { report(id); return; }
    const entry = entries.get(id);
    if (visited.has(id) || !entry) return;
    visiting.add(id);
    for (const dependency of dependencies(entry)) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of entries.keys()) visit(id);
}

/** Step 1 运行时尚未消费的修饰符属性维度，待 Step 2 落地对应数值公式与回归测试后放开。 */
const UNSUPPORTED_MODIFIER_STATS: ReadonlySet<ModifierStat> = new Set([
  'hpRegen', 'mpRegen', 'critDamage', 'mpCostPct',
  'stunResist', 'sleepResist', 'silenceResist', 'rootResist', 'dotResist',
]);

/**
 * 静态数据包完整性与 fail-closed 校验：
 * - 先检查全部跨表外键、等级边界、职业/任务 DAG 与中文文案完备性；
 * - 对当前引擎尚未实现的特性（Step 1 门禁项及永不开放的 customHandler/modifier.scope）
 *   无条件收集错误，确保非法或未落地配置绝不会静默生效。
 */
export function validateGameDataIntegrity(registry: GameDataRegistry, locales: LocalePack): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const ref = (owner: string, field: string, id: string, target: ReadonlyMap<string, unknown>) => {
    if (!target.has(id)) errors.push(`${owner}: missing ${field} ${id}`);
  };
  const modifiers = (owner: string, entries: readonly ModifierEntry[]) => {
    for (const { stat, scope, condition } of entries) {
      if (scope !== undefined) errors.push(`${owner}: unsupported modifier.scope ${scope}`);
      if (condition !== undefined) errors.push(`${owner}: unsupported modifier.condition ${condition.type}`);
      if (UNSUPPORTED_MODIFIER_STATS.has(stat)) errors.push(`${owner}: unsupported modifier.stat ${stat}`);
    }
  };
  const conditions = (owner: string, entries: readonly UnlockCondition[]) => {
    for (const condition of entries) {
      switch (condition.type) {
        case 'JOB_LEVEL': ref(owner, 'jobId', condition.jobId, registry.jobs); break;
        case 'ITEM_OWNED': ref(owner, 'itemId', condition.itemId, registry.items); break;
        case 'QUEST_COMPLETED': ref(owner, 'questId', condition.questId, registry.quests); break;
        case 'SKILL_LEVEL':
          if (!SkillIdSchema.safeParse(condition.skillId).success) errors.push(`${owner}: unknown skillId ${condition.skillId}`);
          break;
      }
    }
  };
  const checkSkill = (owner: string, field: string, id: string, level: number) => {
    ref(owner, field, id, registry.combatSkills);
    const skill = registry.combatSkills.get(id);
    if (skill && level > skill.levels.length) errors.push(`${owner}: invalid level ${level} for ${id}`);
  };
  for (const race of registry.races.values()) {
    modifiers(race.id, race.racialModifiers);
    for (const id of race.starterJobIds) {
      ref(race.id, 'starterJobId', id, registry.jobs);
      const job = registry.jobs.get(id);
      if (job && (job.raceId !== race.id || job.tier !== 0)) errors.push(`${race.id}: invalid starterJobId ${id}`);
    }
  }
  // 即使某些系统尚未在 Step 1 运行时落地，仍先校验其跨表外键，再按 fail-closed 规则显式拒绝。
  for (const item of registry.items.values()) {
    modifiers(item.id, item.modifiers ?? []);
    if (item.armorSetId !== undefined) {
      ref(item.id, 'armorSetId', item.armorSetId, registry.armorSets);
      errors.push(`${item.id}: unsupported armorSetId ${item.armorSetId}`);
    }
    const effect = item.consumableEffect;
    if (effect?.applyStatusId !== undefined) {
      ref(item.id, 'applyStatusId', effect.applyStatusId, registry.statuses);
      errors.push(`${item.id}: unsupported consumable applyStatusId ${effect.applyStatusId}`);
    }
    if (effect?.restoreMp !== undefined) errors.push(`${item.id}: unsupported consumable restoreMp`);
    if (effect?.cleanseDebuffs !== undefined) errors.push(`${item.id}: unsupported consumable cleanseDebuffs`);
    if (effect && effect.cooldownMs > 0) errors.push(`${item.id}: unsupported consumable cooldownMs`);
    if (item.category === 'soulshot' || item.category === 'spiritshot') errors.push(`${item.id}: unsupported shot category ${item.category}`);
  }
  for (const set of registry.armorSets.values()) {
    for (const id of set.requiredItemIds) {
      ref(set.id, 'requiredItemId', id, registry.items);
      const item = registry.items.get(id);
      if (item && !item.equipSlot) errors.push(`${set.id}: requiredItemId is not equipment ${id}`);
    }
    if (set.optionalShieldId) {
      ref(set.id, 'optionalShieldId', set.optionalShieldId, registry.items);
      const item = registry.items.get(set.optionalShieldId);
      if (item && item.equipSlot !== 'shield') errors.push(`${set.id}: invalid optionalShieldId ${item.id}`);
    }
    modifiers(set.id, set.setModifiers);
    modifiers(set.id, set.shieldModifiers ?? []);
    errors.push(`${set.id}: unsupported armorSet`);
  }
  for (const action of registry.gatheringActions.values()) {
    ref(action.id, 'outputItemId', action.outputItemId, registry.items);
    if (action.zoneId) ref(action.id, 'zoneId', action.zoneId, registry.zones);
  }
  for (const recipe of registry.craftingRecipes.values()) {
    ref(recipe.id, 'outputItemId', recipe.outputItemId, registry.items);
    for (const input of recipe.inputs) ref(recipe.id, 'input itemId', input.itemId, registry.items);
    if (recipe.goldCost > 0) errors.push(`${recipe.id}: unsupported crafting goldCost`);
  }
  for (const table of registry.dropTables.values()) {
    for (const { itemId, minQty, maxQty } of table.entries) {
      if (itemId !== null) ref(table.id, 'itemId', itemId, registry.items);
      if (minQty > maxQty) errors.push(`${table.id}: minQty exceeds maxQty`);
    }
  }
  for (const status of registry.statuses.values()) {
    modifiers(status.id, status.modifiers);
    errors.push(`${status.id}: unsupported status`);
  }
  for (const skill of registry.combatSkills.values()) {
    if (skill.customHandler !== undefined) errors.push(`${skill.id}: unsupported customHandler ${skill.customHandler}`);
    if (skill.kind !== 'active' && skill.kind !== 'passive') errors.push(`${skill.id}: unsupported skill kind ${skill.kind}`);
    if (skill.requiredWeaponTypes !== undefined) errors.push(`${skill.id}: unsupported requiredWeaponTypes`);
    for (const level of skill.levels) {
      for (const key of ['mpCost', 'hpCost', 'castTimeMs'] as const) {
        if (level[key] > 0) errors.push(`${skill.id}: unsupported ${key}`);
      }
      modifiers(skill.id, level.passiveModifiers ?? []);
      if (level.toggleStatusId) {
        ref(skill.id, 'toggleStatusId', level.toggleStatusId, registry.statuses);
        const status = registry.statuses.get(level.toggleStatusId);
        if (status && status.category !== 'toggle') errors.push(`${skill.id}: invalid toggleStatusId ${status.id}`);
      }
      for (const effect of level.effects ?? []) {
        if (effect.type === 'DEAL_DAMAGE' && effect.ignoreShield) {
          errors.push(`${skill.id}: unsupported ignoreShield`);
        } else if (effect.type === 'APPLY_STATUS') {
          ref(skill.id, 'statusId', effect.statusId, registry.statuses);
          errors.push(`${skill.id}: unsupported APPLY_STATUS ${effect.statusId}`);
        } else if (effect.type === 'CLEANSE' || effect.type === 'RESTORE_MP') {
          errors.push(`${skill.id}: unsupported ${effect.type}`);
        }
      }
    }
  }
  for (const monster of registry.monsters.values()) {
    ref(monster.id, 'zoneId', monster.zoneId, registry.zones);
    ref(monster.id, 'dropTableId', monster.dropTableId, registry.dropTables);
    for (const { skillId, skillLevel } of monster.skills) {
      checkSkill(monster.id, 'skillId', skillId, skillLevel);
      const skill = registry.combatSkills.get(skillId);
      if (skill && skill.kind !== 'active') errors.push(`${monster.id}: monster skill must be active ${skillId}`);
    }
    if (monster.goldRange[0] > monster.goldRange[1]) errors.push(`${monster.id}: inverted goldRange`);
  }
  for (const job of registry.jobs.values()) {
    ref(job.id, 'raceId', job.raceId, registry.races);
    if (job.parentJobId !== null) {
      ref(job.id, 'parentJobId', job.parentJobId, registry.jobs);
      const parent = registry.jobs.get(job.parentJobId);
      if (parent && parent.raceId !== job.raceId) errors.push(`${job.id}: parentJobId race mismatch ${parent.id}`);
      if (parent && parent.tier !== job.tier - 1) errors.push(`${job.id}: parentJobId tier mismatch ${parent.id}`);
    }
    modifiers(job.id, job.passiveModifiers);
    const seen = new Set<string>();
    for (const { skillId, skillLevel, autoLearn } of job.learnableSkills) {
      checkSkill(job.id, 'learnable skillId', skillId, skillLevel);
      const key = `${skillId}@${skillLevel}`;
      if (seen.has(key)) errors.push(`${job.id}: duplicate learnable skill ${key}`);
      seen.add(key);
      if (!autoLearn) errors.push(`${job.id}: unsupported manual learnable skill ${key}`);
    }
    conditions(job.id, job.unlockConditions);
  }
  checkCycles(registry.jobs, (job) => [
    ...(job.parentJobId === null ? [] : [job.parentJobId]),
    ...job.unlockConditions.flatMap((condition) => condition.type === 'JOB_LEVEL' ? [condition.jobId] : []),
  ], (id) => errors.push(`Job unlock cycle includes ${id}`));
  for (const cert of registry.subclassCertifications.values()) {
    modifiers(cert.id, cert.modifiersPerLevel);
    errors.push(`${cert.id}: unsupported subclassCertification`);
  }
  for (const quest of registry.quests.values()) {
    for (const id of quest.allowedRaceIds ?? []) ref(quest.id, 'allowedRaceId', id, registry.races);
    for (const id of quest.allowedJobIds ?? []) ref(quest.id, 'allowedJobId', id, registry.jobs);
    for (const id of quest.prerequisiteQuestIds) ref(quest.id, 'prerequisiteQuestId', id, registry.quests);
    for (const objective of quest.objectives) {
      switch (objective.type) {
        case 'KILL_MONSTER': ref(quest.id, 'objective monsterId', objective.monsterId, registry.monsters); break;
        case 'COLLECT_ITEM':
        case 'CRAFT_ITEM': ref(quest.id, 'objective itemId', objective.itemId, registry.items); break;
        case 'GATHER_ACTION': ref(quest.id, 'objective actionId', objective.actionId, registry.gatheringActions); break;
      }
    }
    for (const { itemId } of quest.rewards.items) ref(quest.id, 'reward itemId', itemId, registry.items);
    errors.push(`${quest.id}: unsupported quest`);
  }
  checkCycles(registry.quests, (quest) => quest.prerequisiteQuestIds, (id) => errors.push(`Quest prerequisite cycle includes ${id}`));
  for (const shop of registry.shops.values()) {
    if (shop.zoneId) ref(shop.id, 'zoneId', shop.zoneId, registry.zones);
    for (const listing of shop.listings) {
      ref(shop.id, 'listing itemId', listing.itemId, registry.items);
      conditions(shop.id, listing.unlockConditions);
    }
    errors.push(`${shop.id}: unsupported shop`);
  }
  // 文案完备性检查：除内部掉落表外，所有可见实体及 4 个生活技能均须具备非空名称与描述。
  const hasText = (entry?: { name: string; desc: string }) => Boolean(entry?.name.trim() && entry.desc.trim());
  for (const [name, group] of Object.entries(registry)) {
    if (name === 'dropTables') continue;
    for (const id of group.keys()) if (!hasText(locales.entities[id])) errors.push(`${id}: missing entity locale`);
  }
  for (const id of SkillIdSchema.options) if (!hasText(locales.skills[id])) errors.push(`${id}: missing skill locale`);
  return { valid: errors.length === 0, errors };
}
