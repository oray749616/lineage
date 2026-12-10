import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { JobSchema } from '../packages/game-data/schemas/job.schema';
import { LocalePackSchema } from '../packages/game-data/schemas/locale.schema';
import { createGameDataRegistry } from '../packages/game-data/src/registry';
import type { Job, LocalePack, ModifierStat, PrimaryStats, Race, SubclassCertification } from '../packages/game-data/src';
import { preservePublishedJobFields } from './preserve-published-job-fields';

// combatStats 将当前职业的每级成长乘以 (等级 - 1)，再应用六维系数。
// 相邻定位的斜率保持接近，避免转职时按当前等级重算造成过大的跳变。
const growthProfiles = {
  fighter: { maxHp: 10, maxMp: 3.5, pAtk: 1.25, mAtk: 0.55, pDef: 0.6, mDef: 0.55 },
  melee: { maxHp: 10.5, maxMp: 3.5, pAtk: 1.45, mAtk: 0.55, pDef: 0.62, mDef: 0.55 },
  tank: { maxHp: 11.5, maxMp: 3.6, pAtk: 1.2, mAtk: 0.55, pDef: 0.73, mDef: 0.62 },
  skirmisher: { maxHp: 9.5, maxMp: 3.6, pAtk: 1.5, mAtk: 0.55, pDef: 0.55, mDef: 0.55 },
  martialSupport: { maxHp: 10.5, maxMp: 4, pAtk: 1.3, mAtk: 0.65, pDef: 0.65, mDef: 0.6 },
  mystic: { maxHp: 8, maxMp: 5.25, pAtk: 0.75, mAtk: 1.25, pDef: 0.45, mDef: 0.65 },
  caster: { maxHp: 8, maxMp: 5.5, pAtk: 0.75, mAtk: 1.5, pDef: 0.45, mDef: 0.65 },
  healer: { maxHp: 8.5, maxMp: 5.75, pAtk: 0.8, mAtk: 1.2, pDef: 0.5, mDef: 0.72 },
  summoner: { maxHp: 8.75, maxMp: 5.5, pAtk: 0.85, mAtk: 1.3, pDef: 0.52, mDef: 0.68 },
} satisfies Record<string, Job['baseStatGrowthPerLevel']>;

type ClassRow = readonly [
  sourceId: number,
  slug: string,
  tier: 0 | 1 | 2 | 3,
  parentSlug: string | null,
  profile: keyof typeof growthProfiles,
  basePrimaryStats?: PrimaryStats,
];

// H5 职业 ID 与父链参照 https://github.com/danielbarion/HighFive/blob/master/java/com/l2jmobius/gameserver/model/base/ClassId.java
// 六维基底参照 https://l2king.net/en/baza/gajd-harakteristiki 的 High Five 表。
// classes.json 的 tier/col_in_tier 仅用于页面排版，不作为职业树输入。
const raceDefinitions = [
  {
    sourceId: 0, slug: 'human', name: '人类', desc: '适应力强，可从战士或法师起步，选择多种战斗专精。',
    classes: [
      [0, 'human_fighter', 0, null, 'fighter', { str: 40, dex: 30, con: 43, int: 21, wit: 11, men: 25 }],
      [10, 'human_mystic', 0, null, 'mystic', { str: 22, dex: 21, con: 27, int: 41, wit: 20, men: 39 }],
      [1, 'warrior', 1, 'human_fighter', 'melee'],
      [4, 'knight', 1, 'human_fighter', 'tank'],
      [7, 'rogue', 1, 'human_fighter', 'skirmisher'],
      [11, 'wizard', 1, 'human_mystic', 'caster'],
      [15, 'cleric', 1, 'human_mystic', 'healer'],
      [2, 'gladiator', 2, 'warrior', 'melee'],
      [3, 'warlord', 2, 'warrior', 'melee'],
      [5, 'paladin', 2, 'knight', 'tank'],
      [6, 'dark_avenger', 2, 'knight', 'tank'],
      [8, 'treasure_hunter', 2, 'rogue', 'skirmisher'],
      [9, 'hawkeye', 2, 'rogue', 'skirmisher'],
      [12, 'sorcerer', 2, 'wizard', 'caster'],
      [13, 'necromancer', 2, 'wizard', 'caster'],
      [14, 'warlock', 2, 'wizard', 'summoner'],
      [16, 'bishop', 2, 'cleric', 'healer'],
      [17, 'prophet', 2, 'cleric', 'healer'],
      [88, 'duelist', 3, 'gladiator', 'melee'],
      [89, 'dreadnought', 3, 'warlord', 'melee'],
      [90, 'phoenix_knight', 3, 'paladin', 'tank'],
      [91, 'hell_knight', 3, 'dark_avenger', 'tank'],
      [92, 'sagittarius', 3, 'hawkeye', 'skirmisher'],
      [93, 'adventurer', 3, 'treasure_hunter', 'skirmisher'],
      [94, 'archmage', 3, 'sorcerer', 'caster'],
      [95, 'soultaker', 3, 'necromancer', 'caster'],
      [96, 'arcana_lord', 3, 'warlock', 'summoner'],
      [97, 'cardinal', 3, 'bishop', 'healer'],
      [98, 'hierophant', 3, 'prophet', 'healer'],
    ],
  },
  {
    sourceId: 1, slug: 'elf', name: '精灵', desc: '战士以敏捷见长，法师擅长快速施法，可走上元素魔法或治疗之路。',
    classes: [
      [18, 'elven_fighter', 0, null, 'fighter', { str: 36, dex: 35, con: 36, int: 23, wit: 14, men: 26 }],
      [25, 'elven_mystic', 0, null, 'mystic', { str: 21, dex: 24, con: 25, int: 37, wit: 23, men: 40 }],
      [19, 'elven_knight', 1, 'elven_fighter', 'tank'],
      [22, 'elven_scout', 1, 'elven_fighter', 'skirmisher'],
      [26, 'elven_wizard', 1, 'elven_mystic', 'caster'],
      [29, 'oracle', 1, 'elven_mystic', 'healer'],
      [20, 'temple_knight', 2, 'elven_knight', 'tank'],
      [21, 'swordsinger', 2, 'elven_knight', 'martialSupport'],
      [23, 'plains_walker', 2, 'elven_scout', 'skirmisher'],
      [24, 'silver_ranger', 2, 'elven_scout', 'skirmisher'],
      [27, 'spellsinger', 2, 'elven_wizard', 'caster'],
      [28, 'elemental_summoner', 2, 'elven_wizard', 'summoner'],
      [30, 'elder', 2, 'oracle', 'healer'],
      [99, 'eva_templar', 3, 'temple_knight', 'tank'],
      [100, 'sword_muse', 3, 'swordsinger', 'martialSupport'],
      [101, 'wind_rider', 3, 'plains_walker', 'skirmisher'],
      [102, 'moonlight_sentinel', 3, 'silver_ranger', 'skirmisher'],
      [103, 'mystic_muse', 3, 'spellsinger', 'caster'],
      [104, 'elemental_master', 3, 'elemental_summoner', 'summoner'],
      [105, 'eva_saint', 3, 'elder', 'healer'],
    ],
  },
  {
    sourceId: 2, slug: 'dark_elf', name: '黑暗精灵', desc: '战士力量出众，法师以强力魔法见长，也可修习召唤或治疗。',
    classes: [
      [31, 'dark_elf_fighter', 0, null, 'fighter', { str: 41, dex: 34, con: 32, int: 25, wit: 12, men: 26 }],
      [38, 'dark_elf_mystic', 0, null, 'mystic', { str: 23, dex: 23, con: 24, int: 44, wit: 19, men: 37 }],
      [32, 'palus_knight', 1, 'dark_elf_fighter', 'tank'],
      [35, 'assassin', 1, 'dark_elf_fighter', 'skirmisher'],
      [39, 'dark_wizard', 1, 'dark_elf_mystic', 'caster'],
      [42, 'shillien_oracle', 1, 'dark_elf_mystic', 'healer'],
      [33, 'shillien_knight', 2, 'palus_knight', 'tank'],
      [34, 'bladedancer', 2, 'palus_knight', 'martialSupport'],
      [36, 'abyss_walker', 2, 'assassin', 'skirmisher'],
      [37, 'phantom_ranger', 2, 'assassin', 'skirmisher'],
      [40, 'spellhowler', 2, 'dark_wizard', 'caster'],
      [41, 'phantom_summoner', 2, 'dark_wizard', 'summoner'],
      [43, 'shillien_elder', 2, 'shillien_oracle', 'healer'],
      [106, 'shillien_templar', 3, 'shillien_knight', 'tank'],
      [107, 'spectral_dancer', 3, 'bladedancer', 'martialSupport'],
      [108, 'ghost_hunter', 3, 'abyss_walker', 'skirmisher'],
      [109, 'ghost_sentinel', 3, 'phantom_ranger', 'skirmisher'],
      [110, 'storm_screamer', 3, 'spellhowler', 'caster'],
      [111, 'spectral_master', 3, 'phantom_summoner', 'summoner'],
      [112, 'shillien_saint', 3, 'shillien_elder', 'healer'],
    ],
  },
  {
    sourceId: 4, slug: 'dwarf', name: '矮人', desc: '体格强健，从战士起步，擅长搜集材料或打造装备。',
    classes: [
      [53, 'dwarven_fighter', 0, null, 'fighter', { str: 39, dex: 29, con: 45, int: 20, wit: 10, men: 27 }],
      [54, 'scavenger', 1, 'dwarven_fighter', 'melee'],
      [56, 'artisan', 1, 'dwarven_fighter', 'melee'],
      [55, 'bounty_hunter', 2, 'scavenger', 'melee'],
      [57, 'warsmith', 2, 'artisan', 'melee'],
      [117, 'fortune_seeker', 3, 'bounty_hunter', 'melee'],
      [118, 'maestro', 3, 'warsmith', 'melee'],
    ],
  },
] satisfies { sourceId: number; slug: string; name: string; desc: string; classes: ClassRow[] }[];

// 源表仅提供效果方向；加算量以本引擎的裸装属性尺度设定，暴击率为 0~1 比例。
const certificationDefinitions = [
  ['novice_attack', '副职-攻击新手', 65, 'pAtk', 2],
  ['novice_defense', '副职-防御新手', 65, 'pDef', 2],
  ['novice_magic_attack', '副职-魔力新手', 65, 'mAtk', 2],
  ['novice_magic_defense', '副职-魔法防御新手', 65, 'mDef', 2],
  ['master_attack', '副职-攻击专家', 75, 'pAtk', 5],
  ['master_defense', '副职-物理防御专家', 75, 'pDef', 4],
  ['master_magic_attack', '副职-魔力专家', 75, 'mAtk', 5],
  ['master_magic_defense', '副职-魔法防御专家', 75, 'mDef', 4],
  ['master_casting', '副职-施法专家', 75, 'castSpd', 15],
  ['master_critical', '副职-致命专家', 75, 'pCritRate', 0.02],
] as const satisfies readonly (readonly [string, string, 65 | 75, ModifierStat, number])[];

interface SourceClass {
  class_id: number;
  race_id: number;
  name: string;
  description: string;
}

interface SourceCertification {
  learn_level: number;
  skill_level: number;
  name: string;
  description: string;
  type: string;
}

function localized(row: { name: string; description: string }) {
  const name = row.name.trim();
  const desc = row.description.trim()
    .replace(/施予近身战斗型伤害/g, '擅长近战')
    .replace(/施予魔法攻击型伤害/g, '擅长攻击魔法')
    .replace(/施予远距离攻击型伤害/g, '擅长远程攻击')
    .replace(/施予背后袭击型伤害/g, '擅长从背后突袭')
    .replace(/属于背后袭击以及远距离攻击型战士/g, '擅长背后突袭和远程攻击')
    .replace(/其特征是运用魔法施予强悍的攻击/g, '可施展强力攻击魔法')
    .replace(/可以转职为各种物理战斗型战士/g, '可转职为多种近战或远程职业')
    .replace(/可以转职为各种可施展魔法伤害以及辅助魔法的魔法师/g, '可转职为攻击或辅助型法师')
    .replace(/利用使魔施予伤害/g, '驱使召唤兽作战')
    .replace(/属于防御型前锋/g, '担任前排防御')
    .replace(/透过挑拨，将敌人的仇恨值集中于自己身上/g, '用挑衅吸引敌人的攻击')
    .replace(/属于队伍支援型(?:战士|魔法师)/g, '擅长支援队友')
    .replace(/具有活用材料来创作的专业能力/g, '擅长利用材料制作物品')
    .replace(/另外也具有收集材料的专业能力/g, '擅长搜集材料')
    .replace(/致命攻击概率/g, '物理暴击率')
    .replace(/魔法抵抗力/g, '魔法防御力')
    .replace(/重装甲/g, '重甲')
    .replace(/轻装甲/g, '轻甲')
    .replace(/长袍/g, '法袍')
    .replace(/透过/g, '通过')
    .replace(/治愈魔法/g, '治疗魔法')
    .replace(/恢复队员的体力/g, '恢复队友的生命值')
    .replace(/使用枪/g, '使用长枪')
    .replace(/以及/g, '和')
    .replace(/[。.!！?？]+$/u, '。');
  if (![name, desc].every((value) => /\p{Script=Han}/u.test(value) && !/\p{Script=Cyrillic}/u.test(value))) {
    throw new Error(`缺失中文文案或含有俄文残片：${name}`);
  }
  return { name, desc };
}

const { values } = parseArgs({ options: { source: { type: 'string' } } });
const sourceDir = values.source ?? process.env.L2DB_DIR;
if (!sourceDir) throw new Error('用法：bun scripts/import-l2db-step3a.ts --source <path>（或设置 L2DB_DIR）');

const coreDir = resolve(import.meta.dir, '../packages/game-data/packs/core');
const readJson = (directory: string, file: string): unknown => JSON.parse(readFileSync(resolve(directory, file), 'utf8'));
const readCore = (file: string) => readJson(coreDir, file);
let existingJobs: Job[] = [];
try {
  existingJobs = JobSchema.array().parse(readCore('jobs/jobs.json'));
} catch (error) {
  if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
}
const sourceClasses = readJson(sourceDir, 'classes.json') as SourceClass[];
const skillGroups = readJson(sourceDir, 'skills_other.json') as { certification: SourceCertification[] } & Record<string, unknown[]>;
const classById = new Map(sourceClasses.map((row) => [row.class_id, row]));
if (classById.size !== sourceClasses.length) throw new Error('classes.json 含有重复职业 ID');

const currentLocale = LocalePackSchema.parse(readCore('locales/zh-CN.json'));
const entities: LocalePack['entities'] = Object.fromEntries(
  Object.entries(currentLocale.entities).filter(([id]) => !/^core:(race|job|cert):/.test(id)),
);
const races: Race[] = [];
const generatedJobs: Job[] = [];
const jobsBySlug = new Map<string, Job>();
const levelByTier = [0, 20, 40, 76] as const;

for (const race of raceDefinitions) {
  const raceId = `core:race:${race.slug}`;
  const starterJobIds: string[] = [];
  for (const [sourceId, slug, tier, parentSlug, profile, basePrimaryStats] of race.classes) {
    const row = classById.get(sourceId);
    if (!row || row.race_id !== race.sourceId) throw new Error(`缺失职业或种族不符：${sourceId}（${slug}）`);
    classById.delete(sourceId);
    const id = `core:job:${slug}`;
    const parent = parentSlug === null ? null : jobsBySlug.get(parentSlug);
    if (parent === undefined) throw new Error(`未找到 ${slug} 的父职业 ${parentSlug}`);
    const job: Job = {
      id, raceId, tier, parentJobId: parent?.id ?? null,
      archetype: parent?.archetype ?? (profile === 'mystic' ? 'mystic' : 'fighter'),
      canBeSubclass: slug !== 'warsmith' && slug !== 'maestro',
      unlockConditions: tier === 0 ? [] : [{ type: 'CHARACTER_LEVEL', minLevel: levelByTier[tier] }],
      ...(basePrimaryStats && { basePrimaryStats }),
      baseStatGrowthPerLevel: growthProfiles[profile],
      passiveModifiers: [], learnableSkills: [],
    };
    if (tier === 0) starterJobIds.push(id);
    generatedJobs.push(job);
    jobsBySlug.set(slug, job);
    const locale = localized(row);
    entities[id] = race.slug === 'human' && tier === 0 ? { ...locale, name: `人类${locale.name}` } : locale;
  }
  const [firstStarter, ...otherStarters] = starterJobIds;
  if (!firstStarter) throw new Error(`种族缺失初始职业：${raceId}`);
  races.push({ id: raceId, starterJobIds: [firstStarter, ...otherStarters], racialModifiers: [] });
  entities[raceId] = { name: race.name, desc: race.desc };
}

const skippedClasses = { 3: 0, 5: 0 };
for (const row of classById.values()) {
  if (row.race_id !== 3 && row.race_id !== 5) throw new Error(`未映射职业：${row.class_id}（${row.name}）`);
  skippedClasses[row.race_id]++;
}

const certifications: SubclassCertification[] = [];
const selectedCertifications = new Set<SourceCertification>();
for (const [slug, name, sourceLevel, stat, value] of certificationDefinitions) {
  const rows = skillGroups.certification.filter((row) => row.name === name).sort((a, b) => a.skill_level - b.skill_level);
  const expectedRanks = sourceLevel === 65 ? 6 : 1;
  if (rows.length !== expectedRanks || rows.some((row, index) =>
    row.learn_level !== sourceLevel || row.skill_level !== index + 1 || row.type !== 'P / P')) {
    throw new Error(`副职认证源数据与预期不符：${name}`);
  }
  for (const row of rows) selectedCertifications.add(row);
  const id = `core:cert:${slug}`;
  certifications.push({
    id, allowedSubclassLevels: sourceLevel === 65 ? [65, 70] : [75],
    maxLevel: sourceLevel === 65 ? 6 : 3,
    modifiersPerLevel: [{ stat, op: 'flat', value }],
  });
  entities[id] = localized(rows[0]!);
}

const skippedCertifications = { 75: [] as SourceCertification[], 80: [] as SourceCertification[] };
for (const row of skillGroups.certification) {
  if (selectedCertifications.has(row)) continue;
  if (row.learn_level !== 75 && row.learn_level !== 80) throw new Error(`未映射副职认证：${row.name}`);
  skippedCertifications[row.learn_level].push(row);
}

const locales = {
  entities: Object.fromEntries(Object.keys(entities).sort().map((id) => [id, entities[id]])),
  skills: currentLocale.skills,
};
const jobs = preservePublishedJobFields(generatedJobs, existingJobs);

// 在写盘前对候选数据运行与 loadCoreGameData 同一套 Schema、引用、DAG 和文案门禁。
createGameDataRegistry({
  manifest: readCore('manifest.json'),
  jobs, races, subclassCertifications: certifications, locales,
  items: readCore('items/items.json'),
  zones: readCore('zones/zones.json'),
  gatheringActions: readCore('skills/gathering.json'),
  craftingRecipes: readCore('skills/crafting.json'),
  combatSkills: readCore('skills/combat_skills.json'),
  monsters: readCore('monsters/monsters.json'),
  dropTables: readCore('drop-tables/drop_tables.json'),
  armorSets: readCore('armor-sets/armor_sets.json'),
  statuses: readCore('statuses/statuses.json'),
  quests: readCore('quests/quests.json'),
  shops: readCore('shops/shops.json'),
});

for (const [file, content] of Object.entries({
  'races/races.json': races,
  'jobs/jobs.json': jobs,
  'jobs/certifications.json': certifications,
  'locales/zh-CN.json': locales,
})) {
  writeFileSync(resolve(coreDir, file), JSON.stringify(content, null, 2) + '\n');
}

console.log(`已导入 ${races.length} 族、${jobs.length} 职业、${certifications.length} 副职认证和 ${races.length + jobs.length + certifications.length} 条实体文案。`);
for (const race of raceDefinitions) {
  const counts = [0, 1, 2, 3].map((tier) => race.classes.filter((row) => row[2] === tier).length);
  console.log(`- ${race.name} ${race.classes.length} 职业（0/1/2/3 转：${counts.join('/')}）`);
}
console.log(`跳过半兽人 ${skippedClasses[3]} 职业、暗天使 ${skippedClasses[5]} 职业，保留至后续扩展。`);
for (const tier of [75, 80] as const) {
  const rows = skippedCertifications[tier];
  const names = [...new Set(rows.map((row) => row.name))].sort();
  const reason = tier === 75 ? '职业专属能力，不属于通用常驻认证' : '神圣变身超出本阶段范围';
  console.log(`跳过 ${tier} 级认证 ${rows.length} 行 / ${names.length} 项（${reason}）：${names.join('、')}`);
}
for (const group of Object.keys(skillGroups).sort()) {
  if (group !== 'certification') console.log(`跳过 ${group} ${skillGroups[group]!.length} 行，不属于副职认证。`);
}
