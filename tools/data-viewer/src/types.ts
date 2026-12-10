export type PackFileKey =
  | 'manifest'
  | 'locale'
  | 'races'
  | 'jobs'
  | 'combatSkills'
  | 'statuses'
  | 'certifications'
  | 'items'
  | 'armorSets'
  | 'zones'
  | 'monsters'
  | 'dropTables'
  | 'gathering'
  | 'crafting'
  | 'quests'
  | 'shops';

export type Step3cCollectionKey =
  | 'items'
  | 'armorSets'
  | 'zones'
  | 'monsters'
  | 'dropTables'
  | 'gathering'
  | 'crafting'
  | 'quests'
  | 'shops';

export type ViewKey =
  | 'overview'
  | 'jobs'
  | 'combatSkills'
  | 'statuses'
  | 'certifications'
  | Step3cCollectionKey
  | 'locale'
  | 'singleFile';

export interface PackFileDef {
  key: PackFileKey;
  path: string;
  label: string;
  isMeta?: boolean;
  step3c?: boolean;
}

export interface ManifestData {
  namespace: string;
  version: string;
}

export interface LocaleEntry {
  name: string;
  desc: string;
}

export interface LocalePackData {
  entities: Record<string, LocaleEntry>;
  skills: Record<string, LocaleEntry>;
}

export interface PrimaryStats {
  str: number;
  dex: number;
  con: number;
  int: number;
  wit: number;
  men: number;
}

export interface StatGrowthPerLevel {
  maxHp: number;
  maxMp: number;
  pAtk: number;
  mAtk: number;
  pDef: number;
  mDef: number;
}

export type ModifierCondition =
  | { type: 'WEAPON_TYPE'; weaponTypes: string[] }
  | { type: 'ARMOR_TYPE'; armorType: string }
  | { type: 'SHIELD_EQUIPPED' };

export interface ModifierEntry {
  stat: string;
  op: 'flat' | 'addPct' | 'mult';
  value: number;
  condition?: ModifierCondition;
  scope?: string;
}

export type UnlockCondition =
  | { type: 'SKILL_LEVEL'; skillId: string; minLevel: number }
  | { type: 'JOB_LEVEL'; jobId: string; minLevel: number }
  | { type: 'CHARACTER_LEVEL'; minLevel: number }
  | { type: 'ITEM_OWNED'; itemId: string; qty: number }
  | { type: 'QUEST_COMPLETED'; questId: string };

export interface RaceData {
  id: string;
  starterJobIds: string[];
  racialModifiers: ModifierEntry[];
}

export interface JobLearnableSkill {
  skillId: string;
  skillLevel: number;
  requiredLevel: number;
  spCost: number;
  goldCost?: number;
  autoLearn?: boolean;
}

export interface JobData {
  id: string;
  raceId: string;
  tier: number;
  parentJobId: string | null;
  archetype: 'fighter' | 'mystic';
  canBeSubclass?: boolean;
  unlockConditions: UnlockCondition[];
  basePrimaryStats?: PrimaryStats;
  baseStatGrowthPerLevel: StatGrowthPerLevel;
  passiveModifiers: ModifierEntry[];
  learnableSkills: JobLearnableSkill[];
}

export type CombatSkillEffect =
  | {
      type: 'DEAL_DAMAGE';
      damageType: 'physical' | 'magic';
      scalingStat: 'pAtk' | 'mAtk';
      power?: number;
      ratio?: number;
      canCrit?: boolean;
      ignoreShield?: boolean;
    }
  | {
      type: 'HEAL_SELF';
      ratioOfDamage?: number;
      flat?: number;
      mAtkRatio?: number;
      maxHpPct?: number;
    }
  | { type: 'RESTORE_MP'; flat: number }
  | {
      type: 'APPLY_STATUS';
      target: 'self' | 'enemy';
      statusId: string;
      chance: number;
      durationMs: number;
    }
  | {
      type: 'CLEANSE';
      maxCount?: number;
      stackGroups?: string[];
    };

export interface CombatSkillLevel {
  level: number;
  mpCost?: number;
  hpCost?: number;
  castTimeMs?: number;
  cooldownMs?: number;
  passiveModifiers?: ModifierEntry[];
  toggleStatusId?: string;
  effects?: CombatSkillEffect[];
}

export type CombatSkillKind = 'passive' | 'active' | 'buff' | 'toggle' | 'song' | 'dance';

export interface CombatSkillData {
  id: string;
  kind: CombatSkillKind;
  requiredWeaponTypes?: string[];
  requiresShield?: boolean;
  levels: CombatSkillLevel[];
  customHandler?: string;
}

export type StatusCategory = 'buff' | 'debuff' | 'song' | 'dance' | 'toggle';
export type StatusControl = 'stun' | 'sleep' | 'silence' | 'root';

export interface StatusEffectData {
  id: string;
  category: StatusCategory;
  stackGroup: string;
  stackOrder: number;
  maxStacks?: number;
  resistStat?: 'con' | 'men' | 'none';
  cleanseable?: boolean;
  persistOnDeath?: boolean;
  control?: StatusControl;
  breakOnDamage?: boolean;
  tickIntervalMs?: number;
  dotDamagePerTick?: number;
  dotDamageType?: 'physical' | 'magic';
  hotHpPerTick?: number;
  hotMpPerTick?: number;
  mpDrainPerTick?: number;
  modifiers?: ModifierEntry[];
}

export interface CertificationData {
  id: string;
  allowedSubclassLevels: number[];
  maxLevel: number;
  modifiersPerLevel: ModifierEntry[];
}

export interface GenericEntity {
  id: string;
  [key: string]: unknown;
}

export interface PackData {
  manifest: ManifestData | null;
  locale: LocalePackData;
  races: RaceData[];
  jobs: JobData[];
  combatSkills: CombatSkillData[];
  statuses: StatusEffectData[];
  certifications: CertificationData[];
  items: GenericEntity[];
  armorSets: GenericEntity[];
  zones: GenericEntity[];
  monsters: GenericEntity[];
  dropTables: GenericEntity[];
  gathering: GenericEntity[];
  crafting: GenericEntity[];
  quests: GenericEntity[];
  shops: GenericEntity[];
}

export interface SkillLearnerRecord {
  job: JobData;
  entries: JobLearnableSkill[];
}

export interface StatusUsageRecord {
  level: number;
  mode: 'toggle' | 'apply';
  target: 'self' | 'enemy';
  chance: number;
  durationMs: number | null;
}

export interface StatusSourceRecord {
  skill: CombatSkillData;
  usages: StatusUsageRecord[];
}

export interface InheritedSkillRow extends JobLearnableSkill {
  sourceJobId: string;
  sourceJobTier: number;
  isDirect: boolean;
}

export interface SearchEntry {
  id: string;
  collectionKey: ViewKey;
  collectionLabel: string;
  name: string;
  desc: string;
  haystack: string;
}

export type SkillFeatureTagKey =
  | 'requiresShield'
  | 'weaponRestricted'
  | 'targetedCleanse'
  | 'maxHpPctHeal'
  | 'basicLifeSteal'
  | 'damageDrain'
  | 'hpCost';

export interface DataIndex {
  locale: LocalePackData;
  entityById: Map<string, unknown>;
  collectionById: Map<string, ViewKey>;
  raceMap: Map<string, RaceData>;
  jobMap: Map<string, JobData>;
  jobsByRace: Map<string, JobData[]>;
  jobChildren: Map<string, JobData[]>;
  jobAncestry: Map<string, JobData[]>;
  skillMap: Map<string, CombatSkillData>;
  statusMap: Map<string, StatusEffectData>;
  certMap: Map<string, CertificationData>;
  skillLearners: Map<string, SkillLearnerRecord[]>;
  statusSources: Map<string, Map<string, StatusSourceRecord>>;
  skillFeatures: Map<string, Set<SkillFeatureTagKey>>;
  statusesByStackGroup: Map<string, StatusEffectData[]>;
  searchEntries: SearchEntry[];
}

export interface SingleFileState {
  name: string;
  size: number;
  data: unknown;
}

export interface NavHistoryEntry {
  view: ViewKey;
  id: string | null;
}

export type SourceMode = 'loading' | 'server' | 'local' | 'file-only' | 'offline';
