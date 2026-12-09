import manifestJson from '../packs/core/manifest.json';
import itemsJson from '../packs/core/items/items.json';
import zonesJson from '../packs/core/zones/zones.json';
import woodcuttingJson from '../packs/core/skills/woodcutting.json';
import smithingJson from '../packs/core/skills/smithing.json';
import combatActiveJson from '../packs/core/skills/combat_active.json';
import monstersJson from '../packs/core/monsters/monsters.json';
import dropTablesJson from '../packs/core/drop-tables/drop_tables.json';
import jobsJson from '../packs/core/jobs/jobs.json';
import zhCN from '../packs/core/locales/zh-CN.json';
import { SkillIdSchema } from '../schemas/common.schema';
import type { ModifierEntry } from '../schemas/common.schema';
import { ItemSchema, type Item } from '../schemas/item.schema';
import { ZoneSchema, type Zone } from '../schemas/zone.schema';
import { CombatSkillSchema, CraftingRecipeSchema, GatheringActionSchema } from '../schemas/skill.schema';
import type { CombatSkill, CraftingRecipe, GatheringAction } from '../schemas/skill.schema';
import { MonsterSchema, type Monster } from '../schemas/monster.schema';
import { DropTableSchema, type DropTable } from '../schemas/drop-table.schema';
import { JobSchema, type Job } from '../schemas/job.schema';
import { LocalePackSchema, type LocalePack } from '../schemas/locale.schema';
import { PackManifestSchema } from '../schemas/manifest.schema';

export interface GameDataRegistry {
  readonly items: ReadonlyMap<string, Item>;
  readonly zones: ReadonlyMap<string, Zone>;
  readonly gatheringActions: ReadonlyMap<string, GatheringAction>;
  readonly craftingRecipes: ReadonlyMap<string, CraftingRecipe>;
  readonly combatSkills: ReadonlyMap<string, CombatSkill>;
  readonly monsters: ReadonlyMap<string, Monster>;
  readonly dropTables: ReadonlyMap<string, DropTable>;
  readonly jobs: ReadonlyMap<string, Job>;
}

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
  readonly locales: unknown;
}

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
  };
  const locales = LocalePackSchema.parse(pack.locales);
  const { errors } = validateGameDataIntegrity(registry, locales);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return { registry, locales };
}

export function loadCoreGameData(): { registry: GameDataRegistry; locales: LocalePack } {
  return createGameDataRegistry({
    manifest: manifestJson,
    items: itemsJson,
    zones: zonesJson,
    gatheringActions: woodcuttingJson,
    craftingRecipes: smithingJson,
    combatSkills: combatActiveJson,
    monsters: monstersJson,
    dropTables: dropTablesJson,
    jobs: jobsJson,
    locales: zhCN,
  });
}

export function validateGameDataIntegrity(registry: GameDataRegistry, locales: LocalePack): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const ref = (owner: string, field: string, id: string, target: ReadonlyMap<string, unknown>) => {
    if (!target.has(id)) errors.push(`${owner}: missing ${field} ${id}`);
  };
  const modifiers = (owner: string, entries: readonly ModifierEntry[]) => {
    for (const { scope } of entries) {
      if (scope !== undefined) errors.push(`${owner}: unsupported modifier.scope ${scope}`);
    }
  };
  for (const item of registry.items.values()) modifiers(item.id, item.modifiers ?? []);
  for (const action of registry.gatheringActions.values()) ref(action.id, 'outputItemId', action.outputItemId, registry.items);
  for (const recipe of registry.craftingRecipes.values()) {
    ref(recipe.id, 'outputItemId', recipe.outputItemId, registry.items);
    for (const input of recipe.inputs) ref(recipe.id, 'input itemId', input.itemId, registry.items);
  }
  for (const table of registry.dropTables.values()) {
    for (const { itemId, minQty, maxQty } of table.entries) {
      if (itemId !== null) ref(table.id, 'itemId', itemId, registry.items);
      if (minQty > maxQty) errors.push(`${table.id}: minQty exceeds maxQty`);
    }
  }
  for (const skill of registry.combatSkills.values()) {
    if (skill.customHandler !== undefined) {
      errors.push(`${skill.id}: unsupported customHandler ${skill.customHandler}`);
    }
    for (const effect of skill.effects) {
      if (effect.type === 'APPLY_STATUS') {
        errors.push(`${skill.id}: unsupported APPLY_STATUS ${effect.statusId}`);
      }
    }
  }
  for (const monster of registry.monsters.values()) {
    ref(monster.id, 'zoneId', monster.zoneId, registry.zones);
    ref(monster.id, 'dropTableId', monster.dropTableId, registry.dropTables);
    for (const { skillId } of monster.skills) ref(monster.id, 'skillId', skillId, registry.combatSkills);
    if (monster.goldRange[0] > monster.goldRange[1]) errors.push(`${monster.id}: inverted goldRange`);
  }
  for (const job of registry.jobs.values()) {
    modifiers(job.id, job.passiveModifiers);
    for (const id of job.unlockedSkillIds) ref(job.id, 'unlocked skillId', id, registry.combatSkills);
    for (const condition of job.unlockConditions) {
      if (condition.type === 'JOB_LEVEL') ref(job.id, 'jobId', condition.jobId, registry.jobs);
      if (condition.type === 'ITEM_OWNED') ref(job.id, 'itemId', condition.itemId, registry.items);
      if (condition.type === 'SKILL_LEVEL' && !SkillIdSchema.safeParse(condition.skillId).success) errors.push(`${job.id}: unknown skillId ${condition.skillId}`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    if (visiting.has(id)) {
      errors.push(`Job unlock cycle includes ${id}`);
      return;
    }
    const job = registry.jobs.get(id);
    if (visited.has(id) || !job) return;
    visiting.add(id);
    for (const condition of job.unlockConditions) if (condition.type === 'JOB_LEVEL') visit(condition.jobId);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of registry.jobs.keys()) visit(id);
  const hasText = (entry?: { name: string; desc: string }) => Boolean(entry?.name.trim() && entry.desc.trim());
  for (const group of [registry.items, registry.zones, registry.gatheringActions, registry.craftingRecipes, registry.combatSkills, registry.monsters, registry.jobs]) {
    for (const id of group.keys()) if (!hasText(locales.entities[id])) errors.push(`${id}: missing entity locale`);
  }
  for (const id of SkillIdSchema.options) if (!hasText(locales.skills[id])) errors.push(`${id}: missing skill locale`);
  return { valid: errors.length === 0, errors };
}
