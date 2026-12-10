import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createGameDataRegistry, JobSchema, LocalePackSchema,
  CombatSkillSchema, type JobLearnableSkill, type LocalePack, StatusEffectSchema,
} from '../packages/game-data/src';
import { skillProfiles, skippedSkills } from './l2db-step3b-skills';

// Step 3A 中四族的 0/1 转子集。原版表仅用于可学等级和 SP，技能效果由精修表显式声明。
const sourceJobs = new Map([
  [0, 'human_fighter'], [10, 'human_mystic'], [1, 'warrior'], [4, 'knight'], [7, 'rogue'], [11, 'wizard'], [15, 'cleric'],
  [18, 'elven_fighter'], [25, 'elven_mystic'], [19, 'elven_knight'], [22, 'elven_scout'], [26, 'elven_wizard'], [29, 'oracle'],
  [31, 'dark_elf_fighter'], [38, 'dark_elf_mystic'], [32, 'palus_knight'], [35, 'assassin'], [39, 'dark_wizard'], [42, 'shillien_oracle'],
  [53, 'dwarven_fighter'], [54, 'scavenger'], [56, 'artisan'],
]);

interface SourceRow {
  class_id: number;
  skill_id: number;
  skill_level: number;
  learn_level: number;
  learn_method: string;
  sp_cost: number | null;
  name: string;
}

function validSourceRow(row: Partial<SourceRow>): row is SourceRow {
  const level = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 99;
  return typeof row.class_id === 'number' && sourceJobs.has(row.class_id)
    && typeof row.skill_id === 'number' && Number.isSafeInteger(row.skill_id) && row.skill_id > 0
    && level(row.skill_level) && level(row.learn_level) && typeof row.learn_method === 'string'
    && (row.sp_cost === null || (typeof row.sp_cost === 'number' && Number.isSafeInteger(row.sp_cost) && row.sp_cost >= 0))
    && typeof row.name === 'string' && row.name.trim().length > 0;
}

const byId = (a: { id: string }, b: { id: string }) => compare(a.id, b.id);
function compare(a: string, b: string): number {
  return a < b ? -1 : Number(a !== b);
}

const { values } = parseArgs({ options: { source: { type: 'string' } } });
const sourcePath = values.source ?? process.env.L2DB_DIR;
if (!sourcePath) throw new Error('用法：bun scripts/import-l2db-step3b.ts --source <文件或目录>（或设置 L2DB_DIR）');
const sourceFile = statSync(sourcePath).isDirectory() ? resolve(sourcePath, 'skills_player.json') : sourcePath;
const coreDir = resolve(import.meta.dir, '../packages/game-data/packs/core');
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const readCore = (file: string) => readJson(resolve(coreDir, file));
const currentJobs = JobSchema.array().parse(readCore('jobs/jobs.json'));
const currentLocale = LocalePackSchema.parse(readCore('locales/zh-CN.json'));
const earlyJobIds = new Set(currentJobs.filter(({ tier }) => tier <= 1).map(({ id }) => id));
const rawSource = readJson(sourceFile);
if (!Array.isArray(rawSource)) throw new Error('skills_player.json 必须是数组');
const rows: SourceRow[] = [];
for (const row of rawSource as Partial<SourceRow>[]) {
  if (typeof row?.class_id !== 'number' || !sourceJobs.has(row.class_id)) continue;
  if (!validSourceRow(row)) throw new Error(`源行字段缺失或无效：${JSON.stringify(row)}`);
  rows.push(row);
}
const sourceRanks = new Map<number, number>();
const sourceNames = new Map<number, string>();
const seenRows = new Set<string>();
const countedJobs = new Set<number>();
for (const { skill_id, skill_level, class_id, name } of rows) {
  const key = `${class_id}:${skill_id}@${skill_level}`;
  if (seenRows.has(key)) throw new Error(`源表含重复学习项：${key}`);
  seenRows.add(key);
  countedJobs.add(class_id);
  sourceRanks.set(skill_id, Math.max(skill_level, sourceRanks.get(skill_id) ?? 0));
  sourceNames.set(skill_id, name);
}
if (rows.length !== 1924 || sourceRanks.size !== 160 || countedJobs.size !== 22 ||
    earlyJobIds.size !== 22 || [...sourceJobs.values()].some((slug) => !earlyJobIds.has(`core:job:${slug}`))) {
  throw new Error(`源表或 Step 3A 职业覆盖变化：${rows.length} 行、${sourceRanks.size} 技能、${countedJobs.size} 个源职业、${earlyJobIds.size} 个目标职业。`);
}

const classified = new Set<number>();
for (const id of [...skillProfiles.map(([id]) => id), ...skippedSkills.flatMap(([, , ids]) => [...ids])]) {
  if (classified.has(id) || !sourceRanks.has(id)) throw new Error(`源技能重复分类或不存在：${id}`);
  classified.add(id);
}
const missing = [...sourceRanks.keys()].filter((id) => !classified.has(id)).sort((a, b) => a - b);
if (missing.length) throw new Error(`源技能未分类：${missing.map((id) => `${id} ${sourceNames.get(id)}`).join('、')}`);

const monsterSkill = (id: string) => id.startsWith('core:cskill:monster_');
const worldStatus = (id: string) => /^core:status:(monster|potion)_/.test(id);
// Validate foreign rows in the final registry, but retain raw JSON (no injected Zod defaults).
function preservedRows<T extends { id: string }>(file: string, owns: (id: string) => boolean, schema: { parse(value: unknown): unknown }): T[] {
  let rows: unknown;
  try { rows = readCore(file); } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  if (!Array.isArray(rows)) throw new Error(`预期数组：${file}`);
  return rows.filter((row) => owns(row.id)).map((row) => { schema.parse(row); return row as T; });
}
const entities: LocalePack['entities'] = Object.fromEntries(
  Object.entries(currentLocale.entities).filter(([id]) => !/^core:(cskill|status):/.test(id) || monsterSkill(id) || worldStatus(id)),
);
const statusesById = new Map<string, typeof StatusEffectSchema['_input']>();
function addStatus(slug: string, definition: Omit<typeof StatusEffectSchema['_input'], 'id'>, locale: LocalePack['entities'][string]): string {
  const id = `core:status:${slug}`;
  const status = { id, ...definition };
  const previous = statusesById.get(id);
  if (previous && (JSON.stringify(previous) !== JSON.stringify(status) || JSON.stringify(entities[id]) !== JSON.stringify(locale))) {
    throw new Error(`同 ID 的状态配置或文案冲突：${id}`);
  }
  statusesById.set(id, status);
  entities[id] = locale;
  return id;
}

const combatSkills: typeof CombatSkillSchema['_input'][] = [];
for (const [sourceId, slug, { name, desc, makeLevel, ...fields }] of skillProfiles) {
  const id = `core:cskill:${slug}`;
  entities[id] = { name, desc };
  const makeRank = (level: number) => ({ level, ...makeLevel(level, addStatus) });
  combatSkills.push({
    id, ...fields, levels: [makeRank(1), ...Array.from({ length: sourceRanks.get(sourceId)! - 1 }, (_, index) => makeRank(index + 2))],
  });
}
combatSkills.sort(byId);
const statuses = [...statusesById.values(), ...preservedRows<typeof StatusEffectSchema['_input']>('statuses/statuses.json', worldStatus, StatusEffectSchema)].sort(byId);

const skillIds = new Map(skillProfiles.map(([sourceId, slug]) => [sourceId, `core:cskill:${slug}`]));
const rowsByJob = new Map<string, JobLearnableSkill[]>();
for (const row of rows) {
  const skillId = skillIds.get(row.skill_id);
  if (!skillId) continue;
  const jobId = `core:job:${sourceJobs.get(row.class_id)}`;
  const autoLearn = row.learn_method === '自动学习';
  const entry: JobLearnableSkill = {
    skillId, skillLevel: row.skill_level, requiredLevel: row.learn_level,
    // 原版 SP 达万级。压缩量级并保留不同职业/等级的成本差异。
    spCost: autoLearn ? 0 : Math.max(1, Math.round(Math.sqrt(row.sp_cost ?? 0) * 0.15)),
    goldCost: 0, autoLearn,
  };
  const list = rowsByJob.get(jobId);
  if (list) list.push(entry);
  else rowsByJob.set(jobId, [entry]);
}

const keyOf = ({ skillId, skillLevel }: JobLearnableSkill) => `${skillId}@${skillLevel}`;
const learnedRanks = new Map<string, number>();
const jobs = currentJobs.map((job) => {
  if (job.tier > 1) {
    if (job.learnableSkills.length) throw new Error(`不应覆盖后续阶段职业技能：${job.id}`);
    return job;
  }

  // 原表的少量一转 Rank 1 与父职业重叠，父链仍可学习这些等级，不重复登记。
  const inherited = job.parentJobId ? rowsByJob.get(job.parentJobId) ?? [] : [];
  const inheritedKeys = new Set(inherited.map(keyOf));
  const learnableSkills = (rowsByJob.get(job.id) ?? []).filter((entry) => !inheritedKeys.has(keyOf(entry)))
    .sort((a, b) => a.requiredLevel - b.requiredLevel || compare(a.skillId, b.skillId) || a.skillLevel - b.skillLevel);
  if (!learnableSkills.length) throw new Error(`职业没有可学习技能：${job.id}`);

  const seen = new Map<string, JobLearnableSkill>();
  for (const entry of [...inherited, ...learnableSkills]) {
    if (seen.has(keyOf(entry))) throw new Error(`职业链可学技能重复：${job.id} ${keyOf(entry)}`);
    seen.set(keyOf(entry), entry);
    learnedRanks.set(entry.skillId, Math.max(entry.skillLevel, learnedRanks.get(entry.skillId) ?? 0));
  }
  for (const { skillId, skillLevel, requiredLevel } of seen.values()) {
    if (skillLevel === 1) continue;
    const previous = seen.get(`${skillId}@${skillLevel - 1}`);
    if (!previous || previous.requiredLevel > requiredLevel) throw new Error(`职业链技能缺少可学前阶：${job.id} ${skillId}@${skillLevel}`);
  }
  return { ...job, learnableSkills };
});

for (const skill of combatSkills) {
  if (learnedRanks.get(skill.id) !== skill.levels.length) throw new Error(`没有职业能学到技能的最高阶：${skill.id}`);
}

const playerSkillCount = combatSkills.length;
combatSkills.push(...preservedRows<typeof CombatSkillSchema['_input']>('skills/combat_skills.json', monsterSkill, CombatSkillSchema));
combatSkills.sort(byId);

const locales: LocalePack = {
  entities: Object.fromEntries(Object.entries(entities).sort(([a], [b]) => compare(a, b))),
  skills: currentLocale.skills,
};
for (const [id, { name, desc }] of Object.entries(locales.entities)) {
  if (!/^core:(cskill|status):/.test(id)) continue;
  if (![name, desc].every((value) => /\p{Script=Han}/u.test(value) && !/\p{Script=Cyrillic}/u.test(value))) {
    throw new Error(`中文文案缺失或含俄文残片：${id}`);
  }
}

createGameDataRegistry({
  manifest: readCore('manifest.json'),
  jobs, locales, combatSkills, statuses,
  races: readCore('races/races.json'),
  subclassCertifications: readCore('jobs/certifications.json'),
  items: readCore('items/items.json'),
  zones: readCore('zones/zones.json'),
  gatheringActions: readCore('skills/gathering.json'),
  craftingRecipes: readCore('skills/crafting.json'),
  monsters: readCore('monsters/monsters.json'),
  dropTables: readCore('drop-tables/drop_tables.json'),
  armorSets: readCore('armor-sets/armor_sets.json'),
  quests: readCore('quests/quests.json'),
  shops: readCore('shops/shops.json'),
});

for (const [file, content] of Object.entries({
  'statuses/statuses.json': statuses,
  'skills/combat_skills.json': combatSkills,
  'jobs/jobs.json': jobs,
  'locales/zh-CN.json': locales,
})) {
  writeFileSync(resolve(coreDir, file), JSON.stringify(content, null, 2) + '\n');
}

console.log(`已核对源表 ${rows.length} 行、${countedJobs.size} 职业，已分类 ${classified.size}/${sourceRanks.size} 技能。`);
console.log(`已导入 ${combatSkills.length} 技能、${statuses.length} 状态和 ${jobs.reduce((sum, job) => sum + job.learnableSkills.length, 0)} 个可学等级，跳过 ${classified.size - playerSkillCount} 技能。`);
for (const [category, reason, ids] of skippedSkills) {
  console.log(`- unsupported:${category} (${ids.length}) ${reason}：${[...ids].sort((a, b) => a - b).map((id) => `${id} ${sourceNames.get(id)}`).join('、')}`);
}
