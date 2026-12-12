import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createGameDataRegistry, JobSchema, LocalePackSchema, type GameDataRegistry } from '../packages/game-data/src';
import { buildContent } from './step3c-content';

const { values } = parseArgs({ options: { source: { type: 'string' } } });
const source = values.source ?? process.env.L2DB_DIR;
if (!source) throw new Error('用法：bun scripts/generate-core-step3c.ts --source <l2db 目录>（或设置 L2DB_DIR）');
const core = resolve(import.meta.dir, '../packages/game-data/packs/core');
const json = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const read = (file: string) => json(resolve(core, file));
const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : Number(a.id !== b.id);

// 只把源表当作身份与设定参照。等级、战斗量纲及收益均由精修曲线决定。
function verifySource(dir: string, selected: readonly { npcId: number; name: string }[]) {
  type Reference = { npc_id: number; name: string; level: number; exp: number; hp: number };
  const wanted = new Set(selected.map((row) => row.npcId));
  if (wanted.size !== selected.length) throw new Error('精修表含重复源 NPC');
  function index(file: string) {
    const rows = json(resolve(dir, file));
    if (!Array.isArray(rows)) throw new Error(`预期数组：${file}`);
    const indexed = new Map<number, Reference>();
    for (const row of rows) {
      if (!wanted.has(row?.npc_id)) continue;
      if (indexed.has(row.npc_id)) throw new Error(`重复源记录：${file} ${row.npc_id}`);
      indexed.set(row.npc_id, row);
    }
    return indexed;
  }
  const list = index('monsters_list.json');
  const detail = index('monsters_detail.json'); // 此导出仅为部分等级提供详情。
  for (const { npcId, name } of selected) {
    const row = list.get(npcId);
    if (!row || row.name !== name || !Number.isInteger(row.level) || row.level < 1 || row.level > 40
      || !Number.isSafeInteger(row.hp) || !Number.isSafeInteger(row.exp) || !(row.hp > 0 && row.hp < 50_000 && row.exp > 0)) throw new Error(`源怪物不符：${npcId} ${name}`);
    const other = detail.get(npcId);
    if (other && (['name', 'level', 'hp', 'exp'] as const).some((k) => other[k] !== row[k])) throw new Error(`详情与索引冲突：${npcId}`);
  }
}

function verifyEconomy(reg: GameDataRegistry) {
  const prices = new Map<string, number>();
  for (const shop of reg.shops.values()) for (const { itemId, bundleQty, buyPrice } of shop.listings) {
    if (buyPrice <= reg.items.get(itemId)!.sellPrice * bundleQty) throw new Error(`可转卖套利：${shop.id} ${itemId}`);
    prices.set(itemId, Math.min(prices.get(itemId) ?? Infinity, buyPrice / bundleQty));
  }
  // 将买来的材料逐层精炼：不能仅检查「买成品、卖成品」而漏掉间接原料路径。
  for (let pass = 0; pass <= reg.craftingRecipes.size; pass++) {
    let changed = false;
    for (const recipe of reg.craftingRecipes.values()) {
      const cost = recipe.inputs.reduce((sum, row) => sum + row.qty * (prices.get(row.itemId) ?? Infinity), recipe.goldCost);
      if (reg.items.get(recipe.outputItemId)!.sellPrice * recipe.outputQty >= cost) throw new Error(`制造转卖无价差：${recipe.id}`);
      if (cost / recipe.outputQty < (prices.get(recipe.outputItemId) ?? Infinity)) {
        prices.set(recipe.outputItemId, cost / recipe.outputQty);
        changed = true;
      }
    }
    if (!changed) return;
  }
  throw new Error('制造成本未收敛，请检查循环配方');
}

// 3C 只接管世界内容、monster_* 战斗技能、potion_*/monster_* 状态和晋升任务条件。
const skillFile = 'skills/combat_skills.json';
const statusFile = 'statuses/statuses.json';
function publishedRows(file: string, owned: RegExp): { id: string }[] {
  const rows = read(file);
  if (!Array.isArray(rows)) throw new Error(`预期数组：${file}`);
  return rows.filter((row) => !owned.test(row.id));
}
const skills = publishedRows(skillFile, /^core:cskill:monster_/);
const statuses = publishedRows(statusFile, /^core:status:(potion|monster)_/);
const locale = LocalePackSchema.parse(read('locales/zh-CN.json'));
const foreignIds = new Set([...skills, ...statuses].map(({ id }) => id));
const publishedText = Object.fromEntries(Object.entries(locale.entities).filter(([id]) => /^core:(race|job|cert):/.test(id) || foreignIds.has(id)));
const data = buildContent(JobSchema.array().parse(read('jobs/jobs.json')), publishedText);
verifySource(source, data.sources);
const pack = {
  ...data, manifest: read('manifest.json'), races: read('races/races.json'), subclassCertifications: read('jobs/certifications.json'),
  combatSkills: [...skills, ...data.combatSkills].sort(byId), statuses: [...statuses, ...data.statuses].sort(byId),
  locales: { entities: Object.fromEntries(Object.keys(data.text).sort().map((id) => [id, data.text[id]])), skills: locale.skills },
};
const { registry } = createGameDataRegistry(pack);
verifyEconomy(registry);
const { manifest, ...collections } = registry;
const visibleIds = new Set(Object.entries(collections).filter(([key]) => key !== 'dropTables').flatMap(([, rows]) => [...rows.keys()]));
for (const key of Object.keys(data.text)) if (!visibleIds.has(key)) throw new Error(`孤立文案：${key}`);
for (const [id, row] of Object.entries({ ...data.text, ...locale.skills })) {
  if (![row.name, row.desc].every((s) => /\p{Script=Han}/u.test(s) && !/\p{Script=Cyrillic}/u.test(s))) throw new Error(`无效中文：${id}`);
}
for (const group of Object.values(collections)) if (!group.size) throw new Error('核心集合不能为空');
for (const [file, content] of Object.entries({
  'items/items.json': pack.items, 'zones/zones.json': pack.zones, 'monsters/monsters.json': pack.monsters,
  'drop-tables/drop_tables.json': pack.dropTables, 'armor-sets/armor_sets.json': pack.armorSets,
  'skills/gathering.json': pack.gatheringActions, 'skills/crafting.json': pack.craftingRecipes,
  'quests/quests.json': pack.quests, 'shops/shops.json': pack.shops, 'jobs/jobs.json': pack.jobs,
  [skillFile]: pack.combatSkills, [statusFile]: pack.statuses, 'locales/zh-CN.json': pack.locales,
})) writeFileSync(resolve(core, file), JSON.stringify(content, null, 2) + '\n');
console.log(`${manifest.namespace} ${manifest.version} 已核对 ${data.sources.length} 个源怪物；14 个集合与经济校验通过。`);
