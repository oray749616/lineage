import type {
  CombatSkillKind,
  DataIndex,
  GenericEntity,
  InheritedSkillRow,
  JobData,
  JobLearnableSkill,
  LocalePackData,
  ModifierCondition,
  ModifierEntry,
  PackData,
  PackFileDef,
  PackFileKey,
  SearchEntry,
  SkillFeatureTagKey,
  SkillLearnerRecord,
  StatusCategory,
  StatusControl,
  StatusEffectData,
  StatusSourceRecord,
  StatusUsageRecord,
  Step3cCollectionKey,
  ViewKey,
} from '../types';

export const PACK_FILES: readonly PackFileDef[] = [
  { key: 'manifest', path: 'manifest.json', label: '包清单', isMeta: true },
  { key: 'locale', path: 'locales/zh-CN.json', label: '语言包', isMeta: true },
  { key: 'races', path: 'races/races.json', label: '种族' },
  { key: 'jobs', path: 'jobs/jobs.json', label: '职业树' },
  { key: 'combatSkills', path: 'skills/combat_skills.json', label: '战斗技能' },
  { key: 'statuses', path: 'statuses/statuses.json', label: '状态效果' },
  { key: 'certifications', path: 'jobs/certifications.json', label: '副职认证' },
  { key: 'items', path: 'items/items.json', label: '物品', step3c: true },
  { key: 'armorSets', path: 'armor-sets/armor_sets.json', label: '套装', step3c: true },
  { key: 'zones', path: 'zones/zones.json', label: '区域', step3c: true },
  { key: 'monsters', path: 'monsters/monsters.json', label: '怪物', step3c: true },
  { key: 'dropTables', path: 'drop-tables/drop_tables.json', label: '掉落表', step3c: true },
  { key: 'gathering', path: 'skills/gathering.json', label: '采集', step3c: true },
  { key: 'crafting', path: 'skills/crafting.json', label: '制造', step3c: true },
  { key: 'quests', path: 'quests/quests.json', label: '任务', step3c: true },
  { key: 'shops', path: 'shops/shops.json', label: '商店', step3c: true },
];

export const STEP3C_KEYS: readonly Step3cCollectionKey[] = [
  'items',
  'armorSets',
  'zones',
  'monsters',
  'dropTables',
  'gathering',
  'crafting',
  'quests',
  'shops',
];

export const PRIMARY_STATS = [
  { key: 'str', label: 'STR 力量' },
  { key: 'dex', label: 'DEX 敏捷' },
  { key: 'con', label: 'CON 体质' },
  { key: 'int', label: 'INT 智力' },
  { key: 'wit', label: 'WIT 智慧' },
  { key: 'men', label: 'MEN 精神' },
] as const;

export const GROWTH_STATS = [
  { key: 'maxHp', label: '最大 HP' },
  { key: 'maxMp', label: '最大 MP' },
  { key: 'pAtk', label: '物理攻击' },
  { key: 'mAtk', label: '魔法攻击' },
  { key: 'pDef', label: '物理防御' },
  { key: 'mDef', label: '魔法防御' },
] as const;

export const STAT_LABELS: Readonly<Record<string, string>> = {
  str: '力量 (STR)',
  dex: '敏捷 (DEX)',
  con: '体质 (CON)',
  int: '智力 (INT)',
  wit: '智慧 (WIT)',
  men: '精神 (MEN)',
  miningIntervalMs: '采矿间隔',
  herbalismIntervalMs: '采药间隔',
  smithingIntervalMs: '锻造间隔',
  alchemyIntervalMs: '炼金间隔',
  doubleDropChance: '双倍掉落率',
  maxHp: '最大生命',
  maxMp: '最大法力',
  hpRegen: '生命恢复',
  mpRegen: '法力恢复',
  pAtk: '物理攻击',
  mAtk: '魔法攻击',
  pDef: '物理防御',
  mDef: '魔法防御',
  atkSpd: '攻击速度',
  castSpd: '施法速度',
  pCritRate: '物理暴击率',
  mCritRate: '魔法暴击率',
  critDamage: '暴击伤害',
  accuracy: '命中',
  evasion: '闪避',
  damageTakenPct: '承受伤害倍率',
  healReceivedPct: '受治疗效果',
  mpCostPct: '法力消耗倍率',
  lifeStealPct: '普攻吸血',
  stunResist: '眩晕抗性',
  sleepResist: '睡眠抗性',
  silenceResist: '沉默抗性',
  rootResist: '束缚抗性',
  dotResist: '持续伤害抗性',
};

const RATIO_FLAT_STATS = new Set<string>([
  'doubleDropChance',
  'pCritRate',
  'mCritRate',
  'critDamage',
  'damageTakenPct',
  'healReceivedPct',
  'mpCostPct',
  'lifeStealPct',
  'stunResist',
  'sleepResist',
  'silenceResist',
  'rootResist',
  'dotResist',
]);

const MS_STATS = new Set<string>([
  'miningIntervalMs',
  'herbalismIntervalMs',
  'smithingIntervalMs',
  'alchemyIntervalMs',
]);

export const OP_LABELS: Readonly<Record<ModifierEntry['op'], string>> = {
  flat: '固定',
  addPct: '百分比',
  mult: '独立乘区',
};

export const WEAPON_LABELS: Readonly<Record<string, string>> = {
  sword: '单手剑',
  two_hand_sword: '双手剑',
  blunt: '单手钝器',
  two_hand_blunt: '双手钝器',
  dagger: '匕首',
  bow: '弓',
  polearm: '枪戟',
  fist: '拳套',
  dual: '双刀',
  staff: '法杖',
};

export const ARMOR_LABELS: Readonly<Record<string, string>> = {
  heavy: '重甲',
  light: '轻甲',
  robe: '法袍',
  shield: '盾牌',
  jewelry: '饰品',
};

export const SKILL_KIND_META: Readonly<Record<CombatSkillKind, { label: string; color: string }>> = {
  passive: { label: '被动', color: 'default' },
  active: { label: '主动', color: 'orange' },
  buff: { label: '增益', color: 'green' },
  toggle: { label: '开关', color: 'purple' },
  song: { label: '战歌', color: 'cyan' },
  dance: { label: '战舞', color: 'blue' },
};

export const STATUS_CATEGORY_META: Readonly<
  Record<StatusCategory, { label: string; short: string; color: string }>
> = {
  buff: { label: '增益 (buff)', short: '增益', color: 'green' },
  debuff: { label: '减益 (debuff)', short: '减益', color: 'red' },
  toggle: { label: '开关 (toggle)', short: '开关', color: 'purple' },
  song: { label: '战歌 (song)', short: '战歌', color: 'cyan' },
  dance: { label: '战舞 (dance)', short: '战舞', color: 'blue' },
};

export const CONTROL_LABELS: Readonly<Record<StatusControl, string>> = {
  stun: '眩晕',
  sleep: '睡眠',
  silence: '沉默',
  root: '束缚',
};

export const RESIST_LABELS: Readonly<Record<string, string>> = {
  con: '体质 (CON)',
  men: '精神 (MEN)',
  none: '无抵抗',
};

export const ARCHETYPE_LABELS: Readonly<Record<'fighter' | 'mystic', string>> = {
  fighter: '战士系',
  mystic: '法师系',
};

export const DAMAGE_TYPE_LABELS: Readonly<Record<'physical' | 'magic', string>> = {
  physical: '物理',
  magic: '魔法',
};

export const SKILL_FEATURE_TAGS: readonly { key: SkillFeatureTagKey; label: string }[] = [
  { key: 'requiresShield', label: '需盾牌' },
  { key: 'weaponRestricted', label: '武器限制' },
  { key: 'targetedCleanse', label: '定向净化' },
  { key: 'maxHpPctHeal', label: '最大HP%回血' },
  { key: 'basicLifeSteal', label: '普攻吸血' },
  { key: 'damageDrain', label: '技能吸血' },
  { key: 'hpCost', label: '消耗HP' },
];

export const ID_PATTERN = /^[a-z0-9_]+:[a-z0-9_]+:[a-z0-9_]+$/;

export function createEmptyPack(): PackData {
  return {
    manifest: null,
    locale: { entities: {}, skills: {} },
    races: [],
    jobs: [],
    combatSkills: [],
    statuses: [],
    certifications: [],
    items: [],
    armorSets: [],
    zones: [],
    monsters: [],
    dropTables: [],
    gathering: [],
    crafting: [],
    quests: [],
    shops: [],
  };
}

export function formatNumber(num: number | undefined | null): string {
  if (typeof num !== 'number' || !Number.isFinite(num)) return '-';
  if (Number.isInteger(num)) return num.toLocaleString('en-US');
  return Number(num.toFixed(4)).toString();
}

export function formatPct(ratio: number | undefined | null, withSign: boolean): string {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '-';
  const pct = Number((ratio * 100).toFixed(2));
  const sign = withSign && pct > 0 ? '+' : '';
  return `${sign}${pct}%`;
}

export function formatCooldown(ms: number | undefined | null): string {
  if (!ms) return '-';
  if (ms < 1000) return `${ms}ms`;
  const sec = Number((ms / 1000).toFixed(2));
  return `${sec}s`;
}

export function formatCondition(cond: ModifierCondition | undefined): string {
  if (!cond) return '';
  if (cond.type === 'WEAPON_TYPE') {
    const names = cond.weaponTypes.map((w) => WEAPON_LABELS[w] ?? w).join(' / ');
    return `限武器: ${names}`;
  }
  if (cond.type === 'ARMOR_TYPE') {
    return `限防具: ${ARMOR_LABELS[cond.armorType] ?? cond.armorType}`;
  }
  if (cond.type === 'SHIELD_EQUIPPED') {
    return '需装备盾牌';
  }
  return '';
}

export function formatModifierValue(mod: ModifierEntry): string {
  if (mod.op === 'addPct') return formatPct(mod.value, true);
  if (mod.op === 'mult') return `×${formatNumber(mod.value)}`;
  if (RATIO_FLAT_STATS.has(mod.stat)) return formatPct(mod.value, true);
  if (MS_STATS.has(mod.stat)) {
    const sign = mod.value > 0 ? '+' : '';
    return `${sign}${formatNumber(mod.value)}ms`;
  }
  const sign = mod.value > 0 ? '+' : '';
  return `${sign}${formatNumber(mod.value)}`;
}

export function formatModifierText(mod: ModifierEntry): string {
  const statLabel = STAT_LABELS[mod.stat] ?? mod.stat;
  const valText = formatModifierValue(mod);
  const opTag =
    mod.op === 'mult'
      ? ' [乘区]'
      : mod.op === 'addPct' && RATIO_FLAT_STATS.has(mod.stat)
        ? ' [相对%]'
        : '';
  const condText = mod.condition ? ` (${formatCondition(mod.condition)})` : '';
  return `${statLabel} ${valText}${opTag}${condText}`;
}

export function isPositiveModifier(mod: ModifierEntry): boolean {
  const lowerIsBetter =
    mod.stat === 'damageTakenPct' || mod.stat === 'mpCostPct' || MS_STATS.has(mod.stat);
  if (mod.op === 'mult') return lowerIsBetter ? mod.value < 1 : mod.value >= 1;
  return lowerIsBetter ? mod.value <= 0 : mod.value >= 0;
}

export function getEntityText(locale: LocalePackData | undefined, id: string): { name: string; desc: string } {
  if (!locale || !id) return { name: id, desc: '' };
  const entry = locale.entities[id] ?? locale.skills[id];
  if (entry) return { name: entry.name || id, desc: entry.desc || '' };
  return { name: id, desc: '' };
}

export function matchPackFileKey(relativePath: string): PackFileKey | null {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  for (const def of PACK_FILES) {
    if (normalized === def.path || normalized.endsWith(`/${def.path}`)) {
      return def.key;
    }
  }
  return null;
}

export function getCollectionCount(pack: PackData, key: ViewKey): number {
  if (key === 'locale') {
    return Object.keys(pack.locale.entities).length + Object.keys(pack.locale.skills).length;
  }
  if (key === 'overview' || key === 'singleFile') return 0;
  const value = pack[key];
  return Array.isArray(value) ? value.length : 0;
}

export function getViewLabel(key: ViewKey): string {
  if (key === 'overview') return '总览';
  if (key === 'singleFile') return '单文件预览';
  const def = PACK_FILES.find((d) => d.key === key);
  return def ? def.label : key;
}

export function buildDataIndex(pack: PackData): DataIndex {
  const locale: LocalePackData = {
    entities: pack.locale?.entities ?? {},
    skills: pack.locale?.skills ?? {},
  };

  const entityById = new Map<string, unknown>();
  const collectionById = new Map<string, ViewKey>();

  const register = (collectionKey: ViewKey, list: readonly { id: string }[]): void => {
    for (const item of list) {
      if (item && typeof item.id === 'string') {
        entityById.set(item.id, item);
        collectionById.set(item.id, collectionKey);
      }
    }
  };

  register('jobs', pack.jobs);
  register('combatSkills', pack.combatSkills);
  register('statuses', pack.statuses);
  register('certifications', pack.certifications);
  for (const key of STEP3C_KEYS) {
    register(key, pack[key]);
  }
  for (const race of pack.races) {
    entityById.set(race.id, race);
  }

  const raceMap = new Map(pack.races.map((r) => [r.id, r]));
  const jobMap = new Map(pack.jobs.map((j) => [j.id, j]));
  const skillMap = new Map(pack.combatSkills.map((s) => [s.id, s]));
  const statusMap = new Map(pack.statuses.map((s) => [s.id, s]));
  const certMap = new Map(pack.certifications.map((c) => [c.id, c]));

  const jobChildren = new Map<string, JobData[]>();
  const jobsByRace = new Map<string, JobData[]>();
  for (const r of pack.races) jobsByRace.set(r.id, []);

  for (const job of pack.jobs) {
    const raceList = jobsByRace.get(job.raceId) ?? [];
    raceList.push(job);
    jobsByRace.set(job.raceId, raceList);

    if (job.parentJobId) {
      const children = jobChildren.get(job.parentJobId) ?? [];
      children.push(job);
      jobChildren.set(job.parentJobId, children);
    }
  }

  const jobAncestry = new Map<string, JobData[]>();
  for (const job of pack.jobs) {
    const chain: JobData[] = [];
    let cursor: JobData | undefined = job;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor.id)) {
      guard.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parentJobId ? jobMap.get(cursor.parentJobId) : undefined;
    }
    jobAncestry.set(job.id, chain);
  }

  const skillLearners = new Map<string, SkillLearnerRecord[]>();
  for (const job of pack.jobs) {
    const perSkill = new Map<string, JobLearnableSkill[]>();
    for (const entry of job.learnableSkills) {
      const list = perSkill.get(entry.skillId) ?? [];
      list.push(entry);
      perSkill.set(entry.skillId, list);
    }
    for (const [skillId, entries] of perSkill.entries()) {
      entries.sort((a, b) => a.skillLevel - b.skillLevel);
      const learners = skillLearners.get(skillId) ?? [];
      learners.push({ job, entries });
      skillLearners.set(skillId, learners);
    }
  }

  const statusSources = new Map<string, Map<string, StatusSourceRecord>>();
  const recordStatusSource = (statusId: string, skillId: string, usage: StatusUsageRecord): void => {
    const skill = skillMap.get(skillId);
    if (!skill) return;
    let bySkill = statusSources.get(statusId);
    if (!bySkill) {
      bySkill = new Map();
      statusSources.set(statusId, bySkill);
    }
    let rec = bySkill.get(skill.id);
    if (!rec) {
      rec = { skill, usages: [] };
      bySkill.set(skill.id, rec);
    }
    rec.usages.push(usage);
  };

  const skillFeatures = new Map<string, Set<SkillFeatureTagKey>>();
  for (const skill of pack.combatSkills) {
    const tags = new Set<SkillFeatureTagKey>();
    const linkedStatusIds = new Set<string>();

    if (skill.requiresShield) tags.add('requiresShield');
    if (skill.requiredWeaponTypes && skill.requiredWeaponTypes.length > 0) {
      tags.add('weaponRestricted');
    }

    for (const lvl of skill.levels) {
      if (lvl.hpCost && lvl.hpCost > 0) tags.add('hpCost');

      if (lvl.toggleStatusId) {
        linkedStatusIds.add(lvl.toggleStatusId);
        recordStatusSource(lvl.toggleStatusId, skill.id, {
          level: lvl.level,
          mode: 'toggle',
          target: 'self',
          chance: 1,
          durationMs: null,
        });
      }

      for (const mod of lvl.passiveModifiers ?? []) {
        if (mod.stat === 'lifeStealPct') tags.add('basicLifeSteal');
        if (mod.condition?.type === 'WEAPON_TYPE') tags.add('weaponRestricted');
        if (mod.condition?.type === 'SHIELD_EQUIPPED') tags.add('requiresShield');
      }

      for (const eff of lvl.effects ?? []) {
        if (eff.type === 'CLEANSE' && eff.stackGroups && eff.stackGroups.length > 0) {
          tags.add('targetedCleanse');
        }
        if (eff.type === 'HEAL_SELF') {
          if (eff.maxHpPct !== undefined) tags.add('maxHpPctHeal');
          if (eff.ratioOfDamage !== undefined) tags.add('damageDrain');
        }
        if (eff.type === 'APPLY_STATUS') {
          linkedStatusIds.add(eff.statusId);
          recordStatusSource(eff.statusId, skill.id, {
            level: lvl.level,
            mode: 'apply',
            target: eff.target,
            chance: eff.chance,
            durationMs: eff.durationMs,
          });
        }
      }
    }

    for (const statusId of linkedStatusIds) {
      const st = statusMap.get(statusId);
      if (st?.modifiers?.some((m) => m.stat === 'lifeStealPct')) {
        tags.add('basicLifeSteal');
      }
    }

    skillFeatures.set(skill.id, tags);
  }

  const statusesByStackGroup = new Map<string, StatusEffectData[]>();
  for (const st of pack.statuses) {
    const grp = st.stackGroup || '(none)';
    const list = statusesByStackGroup.get(grp) ?? [];
    list.push(st);
    statusesByStackGroup.set(grp, list);
  }
  for (const list of statusesByStackGroup.values()) {
    list.sort((a, b) => a.stackOrder - b.stackOrder);
  }

  const searchEntries: SearchEntry[] = [];
  const addSearch = <T extends { id: string }>(
    collectionKey: ViewKey,
    collectionLabel: string,
    list: readonly T[],
    extraFn?: (item: T) => string,
  ): void => {
    for (const item of list) {
      const text = getEntityText(locale, item.id);
      const extra = extraFn ? extraFn(item) : '';
      searchEntries.push({
        id: item.id,
        collectionKey,
        collectionLabel,
        name: text.name,
        desc: text.desc,
        haystack: `${text.name} ${item.id} ${text.desc} ${extra}`.toLowerCase(),
      });
    }
  };

  addSearch('jobs', '职业', pack.jobs, (j) => {
    const raceName = getEntityText(locale, j.raceId).name;
    return `${raceName} ${j.archetype} ${ARCHETYPE_LABELS[j.archetype]} ${j.tier}转`;
  });
  addSearch('combatSkills', '战斗技能', pack.combatSkills, (s) => {
    const km = SKILL_KIND_META[s.kind];
    const ftags = Array.from(skillFeatures.get(s.id) ?? [])
      .map((k) => SKILL_FEATURE_TAGS.find((t) => t.key === k)?.label ?? k)
      .join(' ');
    const weapons = (s.requiredWeaponTypes ?? []).map((w) => WEAPON_LABELS[w] ?? w).join(' ');
    return `${s.kind} ${km.label} ${ftags} ${weapons}`;
  });
  addSearch('statuses', '状态效果', pack.statuses, (st) => {
    const cm = STATUS_CATEGORY_META[st.category];
    const ctrl = st.control ? `${st.control} ${CONTROL_LABELS[st.control]}` : '';
    return `${st.category} ${cm.label} ${st.stackGroup} ${ctrl}`;
  });
  addSearch('certifications', '副职认证', pack.certifications, (c) =>
    c.allowedSubclassLevels.join(' '),
  );
  for (const key of STEP3C_KEYS) {
    const def = PACK_FILES.find((d) => d.key === key);
    addSearch<GenericEntity>(key, def?.label ?? key, pack[key], (it) =>
      `${String(it.category ?? '')} ${String(it.grade ?? '')}`,
    );
  }

  return {
    locale,
    entityById,
    collectionById,
    raceMap,
    jobMap,
    jobsByRace,
    jobChildren,
    jobAncestry,
    skillMap,
    statusMap,
    certMap,
    skillLearners,
    statusSources,
    skillFeatures,
    statusesByStackGroup,
    searchEntries,
  };
}

export function getInheritedJobSkills(index: DataIndex, jobId: string): InheritedSkillRow[] {
  const chain = index.jobAncestry.get(jobId) ?? [];
  const rows: InheritedSkillRow[] = [];
  for (const ancestor of chain) {
    for (const entry of ancestor.learnableSkills) {
      rows.push({
        ...entry,
        sourceJobId: ancestor.id,
        sourceJobTier: ancestor.tier,
        isDirect: ancestor.id === jobId,
      });
    }
  }
  rows.sort(
    (a, b) =>
      a.requiredLevel - b.requiredLevel ||
      a.skillId.localeCompare(b.skillId) ||
      a.skillLevel - b.skillLevel,
  );
  return rows;
}

export function formatStatusInlineSummary(index: DataIndex, statusId: string): string {
  const st = index.statusMap.get(statusId);
  if (!st) return '';
  const parts: string[] = [];
  if (st.control) {
    parts.push(`控制:${CONTROL_LABELS[st.control]}${st.breakOnDamage ? '(受击解)' : ''}`);
  }
  if (st.dotDamagePerTick !== undefined) {
    const dmgLabel = st.dotDamageType ? DAMAGE_TYPE_LABELS[st.dotDamageType] : '';
    parts.push(`每${formatCooldown(st.tickIntervalMs)}${dmgLabel}伤害${st.dotDamagePerTick}`);
  }
  if (st.hotHpPerTick !== undefined) {
    parts.push(`每${formatCooldown(st.tickIntervalMs)}回血${st.hotHpPerTick}`);
  }
  if (st.hotMpPerTick !== undefined) {
    parts.push(`每${formatCooldown(st.tickIntervalMs)}回蓝${st.hotMpPerTick}`);
  }
  if (st.mpDrainPerTick !== undefined) {
    parts.push(`每${formatCooldown(st.tickIntervalMs)}耗蓝${st.mpDrainPerTick}`);
  }
  for (const m of st.modifiers ?? []) {
    parts.push(formatModifierText(m));
  }
  return parts.join('；');
}
