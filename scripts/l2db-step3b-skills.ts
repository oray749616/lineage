import type {
  CombatSkillEffectSchema, CombatSkillLevelSchema, CombatSkillSchema, ModifierCondition, ModifierEntry, ModifierStat,
  StatusEffectSchema, WeaponType,
} from '../packages/game-data/src';

type Skill = typeof CombatSkillSchema['_input'];
type Level = Omit<typeof CombatSkillLevelSchema['_input'], 'level'>;
type Effect = typeof CombatSkillEffectSchema['_input'];
type Status = typeof StatusEffectSchema['_input'];
type Locale = { name: string; desc: string };
type Profile = Locale & Omit<Skill, 'id' | 'levels'> & {
  makeLevel: (rank: number, addStatus: AddStatus) => Level;
};
type WeaponTypes = [WeaponType, ...WeaponType[]];
type AddStatus = (slug: string, status: Omit<Status, 'id'>, locale: Locale) => string;

const round = (value: number) => Math.round(value * 1000) / 1000;
const flat = (stat: ModifierStat, value: number, condition?: ModifierCondition): ModifierEntry =>
  ({ stat, op: 'flat', value: round(value), ...(condition && { condition }) });
const pct = (stat: ModifierStat, value: number, condition?: ModifierCondition): ModifierEntry =>
  ({ ...flat(stat, value, condition), op: 'addPct' });
const weapon = (weaponTypes: WeaponTypes): ModifierCondition => ({ type: 'WEAPON_TYPE', weaponTypes });
const armor = (armorType: 'heavy' | 'light' | 'robe'): ModifierCondition => ({ type: 'ARMOR_TYPE', armorType });

const swords: WeaponTypes = ['sword', 'two_hand_sword'];
const blunts: WeaponTypes = ['blunt', 'two_hand_blunt'];
const swordsAndBlunts: WeaponTypes = [...swords, ...blunts];
const edged: WeaponTypes = [...swords, 'dagger', 'dual'];
const bow: WeaponTypes = ['bow'];
const robe = armor('robe');
const light = armor('light');
const heavy = armor('heavy');
const shield: ModifierCondition = { type: 'SHIELD_EQUIPPED' };

function passive(name: string, desc: string, modifiers: (rank: number) => ModifierEntry[]): Profile {
  return { name, desc, kind: 'passive', makeLevel: (rank) => ({ passiveModifiers: modifiers(rank) }) };
}

function active(
  name: string, desc: string, makeLevel: Profile['makeLevel'],
  equipment: { requiredWeaponTypes?: WeaponTypes; requiresShield?: true } = {},
): Profile {
  return { name, desc, kind: 'active', makeLevel, ...equipment };
}

const apply = (statusId: string, durationMs: number, target: 'self' | 'enemy', chance = 1): Effect =>
  ({ type: 'APPLY_STATUS', target, statusId, chance: round(chance), durationMs });

function strike(damageType: 'physical' | 'magic', power: number, ratio: number): Effect {
  return { type: 'DEAL_DAMAGE', damageType, scalingStat: damageType === 'physical' ? 'pAtk' : 'mAtk', power: round(power), ratio: round(ratio) };
}

function hit(
  name: string, desc: string, damageType: 'physical' | 'magic', power: number, powerStep: number, ratio: number,
  mpCost: number, castTimeMs: number, cooldownMs: number, requiredWeaponTypes?: WeaponTypes,
): Profile {
  return active(name, desc, (rank) => ({
    mpCost: mpCost + Math.floor((rank - 1) / 4), castTimeMs, cooldownMs,
    effects: [strike(damageType, power + (rank - 1) * powerStep, ratio)],
  }), requiredWeaponTypes ? { requiredWeaponTypes } : {});
}

function heal(name: string, desc: string, flatHp: number, hpStep: number, ratio: number, mpCost: number, castTimeMs: number, cooldownMs: number): Profile {
  return active(name, desc, (rank) => ({
    mpCost: mpCost + Math.floor((rank - 1) / 2), castTimeMs, cooldownMs,
    effects: [{ type: 'HEAL_SELF', flat: round(flatHp + (rank - 1) * hpStep), mAtkRatio: ratio }],
  }));
}

function cleanse(name: string, group: 'poison' | 'bleed', mpCost: number, castTimeMs: number): Profile {
  return active(name, group === 'poison' ? '解除自身的中毒状态。' : '解除自身的流血状态。', (rank) => ({
    mpCost: mpCost - rank + 1, castTimeMs, cooldownMs: 5000 - (rank - 1) * 1000,
    effects: [{ type: 'CLEANSE', maxCount: 1, stackGroups: [group] }],
  }));
}

function drain(name: string, ratioOfDamage: number, mpCost: number, castTimeMs: number): Profile {
  // 保留明确要求的伤害吸血机制，不声明引擎尚未实现的暗属性。
  return active(name, `造成魔法伤害，并将实际伤害的 ${ratioOfDamage * 100}% 转化为自身生命值。`, (rank) => ({
    mpCost: mpCost + Math.floor((rank - 1) / 3), castTimeMs, cooldownMs: 5500,
    effects: [strike('magic', 4 + (rank - 1) * 0.65, 1), { type: 'HEAL_SELF', ratioOfDamage }],
  }));
}

function buff(
  name: string, desc: string, group: string, mpCost: number, durationMs: number,
  modifiers: (rank: number) => ModifierEntry[], castTimeMs = 800, orderOffset = 0, statusName = name,
): Profile {
  return {
    name, desc, kind: 'buff',
    makeLevel: (rank, addStatus) => {
      const order = rank + orderOffset;
      const id = addStatus(`${group}_rank_${order}`, {
        category: 'buff', stackGroup: group, stackOrder: order, cleanseable: false, modifiers: modifiers(rank),
      }, { name: statusName, desc });
      return { mpCost: mpCost + rank - 1, castTimeMs, cooldownMs: 8000, effects: [apply(id, durationMs, 'self')] };
    },
  };
}

function debuff(
  name: string, desc: string, group: string, mpCost: number, durationMs: number, modifiers: (rank: number) => ModifierEntry[], orderOffset = 0,
): Profile {
  return active(name, desc, (rank, addStatus) => {
    const order = rank + orderOffset;
    const id = addStatus(`${group}_rank_${order}`, {
      category: 'debuff', stackGroup: group, stackOrder: order, resistStat: 'men', modifiers: modifiers(rank),
    }, { name, desc });
    return {
      mpCost: mpCost + Math.floor((rank - 1) / 2), castTimeMs: 700, cooldownMs: durationMs,
      effects: [apply(id, durationMs, 'enemy', 0.78 + (rank - 1) * 0.015)],
    };
  });
}

function toggle(name: string, desc: string, group: string, modifiers: (rank: number) => ModifierEntry[]): Profile {
  return {
    name, desc, kind: 'toggle',
    makeLevel: (rank, addStatus) => ({
      toggleStatusId: addStatus(`${group}_rank_${rank}`, {
        category: 'toggle', stackGroup: group, stackOrder: rank, cleanseable: false,
        tickIntervalMs: 3000, mpDrainPerTick: rank < 4 ? 1 : 2, modifiers: modifiers(rank),
      }, { name, desc }),
    }),
  };
}

const defenseDesc = '暂时提高自身的物理防御力。';
const mightDesc = '暂时提高自身的物理攻击力。';
const might = (rank: number) => [pct('pAtk', 0.08 + (rank - 1) * 0.04)];
const defense = (rank: number) => [pct('pDef', 0.08 + (rank - 1) * 0.04)];

const stun = (addStatus: AddStatus) => addStatus('stun', {
  category: 'debuff', stackGroup: 'stun', stackOrder: 1, resistStat: 'con', control: 'stun',
}, { name: '眩晕', desc: '暂时无法攻击或施放技能。' });

const dot = (addStatus: AddStatus, group: 'poison' | 'bleed', rank: number) => {
  const poison = group === 'poison';
  const name = poison ? '中毒' : '流血';
  return addStatus(`${group}_rank_${rank}`, {
    category: 'debuff', stackGroup: group, stackOrder: rank, resistStat: 'con', cleanseable: true,
    tickIntervalMs: 2000, dotDamagePerTick: (poison ? 3 : 6) + (rank - 1) * 2, dotDamageType: poison ? 'magic' : 'physical',
  }, { name, desc: `每 2 秒因${name}损失生命值。` });
};

// 每个源 ID 的效果单独审定。等级数与学习门槛由源表提供，数值以 Lv1 裸装约 100 HP / 50 MP / 10 攻击为基准。
export const skillProfiles: readonly (readonly [number, string, Profile])[] = [
  [3, 'power_strike', hit('强力攻击', '用剑或钝器发动强力攻击。', 'physical', 4, 0.85, 1.12, 3, 400, 2800, swordsAndBlunts)],
  [16, 'mortal_blow', hit('致命爆破', '用匕首重击敌人的要害。', 'physical', 6, 1.05, 1.2, 4, 400, 4000, ['dagger'])],
  [21, 'antidote', cleanse('解毒术', 'poison', 3, 400)],
  [34, 'bandage', cleanse('包扎术', 'bleed', 3, 500)],
  [45, 'holy_heal', heal('圣愈术', '恢复自身的生命值。', 24, 3, 0.7, 7, 1100, 7500)],
  [56, 'power_shot', hit('能量箭', '用弓射出强力一箭。', 'physical', 5, 0.95, 1.18, 4, 900, 3600, bow)],
  [58, 'elemental_heal', heal('元素治愈', '恢复自身的生命值。', 16, 2.4, 0.65, 5, 1300, 6500)],
  [61, 'cure_bleeding', cleanse('止血术', 'bleed', 3, 400)],
  [70, 'drain_health', drain('能量夺取', 0.2, 5, 900)],
  [77, 'attack_strengthening', buff('攻击强化', mightDesc, 'might', 4, 60000, might, 800, 0, '力量提升')],
  [78, 'war_cry', buff('战之狂嚎', mightDesc, 'might', 5, 24000, () => [pct('pAtk', 0.2)], 400, 2, '力量提升')],
  [82, 'body_resilience', buff('霸体', '暂时提高物理防御力，但降低闪避。', 'body_resilience', 4, 30000, () => [pct('pDef', 0.07), flat('evasion', -2)], 400)],
  [91, 'defense_strengthening', buff('防御强化', defenseDesc, 'physical_guard', 4, 60000, defense, 800, 0, '物理防御提升')],
  [92, 'shield_stun', active('冲击盾', '装备盾牌时可用盾冲击敌人，使其眩晕。', (rank, addStatus) => ({
    mpCost: 4 + Math.floor((rank - 1) / 5), castTimeMs: 400, cooldownMs: 6500,
    effects: [apply(stun(addStatus), 2400, 'enemy', 0.78 + (rank - 1) * 0.009)],
  }), { requiresShield: true })],
  [96, 'bleed', active('出血术', '有几率使敌人流血，持续受到物理伤害。', (rank, addStatus) => ({
    mpCost: 5 + rank, castTimeMs: 500, cooldownMs: 8000,
    effects: [apply(dot(addStatus, 'bleed', rank), 10000, 'enemy', 0.76 + rank * 0.03)],
  }))],
  [99, 'rapid_shot', buff('快速箭', '暂时提高使用弓时的攻击速度。', 'rapid_shot', 4, 60000, () => [pct('atkSpd', 0.08, weapon(bow))])],
  [100, 'stun_attack', active('昏迷之击', '用钝器猛击敌人，造成伤害并有几率使其眩晕。', (rank, addStatus) => ({
    mpCost: 5 + Math.floor((rank - 1) / 4), castTimeMs: 400, cooldownMs: 7200,
    effects: [strike('physical', 6 + (rank - 1) * 0.85, 1.05), apply(stun(addStatus), 2400, 'enemy', 0.64 + (rank - 1) * 0.014)],
  }), { requiredWeaponTypes: blunts })],
  [101, 'stunning_shot', active('冲击箭', '用弓射击目标，造成伤害并有几率使其眩晕。', (rank, addStatus) => ({
    mpCost: 9 + rank, castTimeMs: 900, cooldownMs: 8200,
    effects: [strike('physical', 16 + rank * 2, 1.22), apply(stun(addStatus), 2400, 'enemy', 0.73 + rank * 0.025)],
  }), { requiredWeaponTypes: bow })],
  [110, 'ultimate_defense', {
    name: '极限防御', desc: '短时间内大幅提高自身的物理防御力与魔法防御力。', kind: 'buff',
    makeLevel: (_rank, addStatus) => ({
      mpCost: 8, castTimeMs: 500, cooldownMs: 50000,
      effects: [apply(addStatus('ultimate_defense', {
        category: 'buff', stackGroup: 'ultimate_defense', stackOrder: 1, cleanseable: false,
        modifiers: [pct('pDef', 0.8), pct('mDef', 0.8)],
      }, { name: '极限防御', desc: '物理防御力与魔法防御力大幅提高。' }), 8000, 'self')],
    }),
  }],
  [115, 'power_break', debuff('能量破坏', '暂时降低敌人的物理攻击力。', 'weaken_attack', 5, 14000, (rank) => [pct('pAtk', -(0.2 + (rank - 1) * 0.03))], 5)],
  [118, 'robe_agility', passive('法师迅捷术', '穿着法袍时提高攻击速度。', () => [pct('atkSpd', 0.12, robe)])],
  [121, 'battle_roar', {
    name: '战斗咆哮', desc: '暂时提高最大生命值 10%，随后恢复新上限的 10%。', kind: 'buff',
    makeLevel: (_rank: number, addStatus: AddStatus) => ({
      mpCost: 6, castTimeMs: 400, cooldownMs: 18000,
      effects: [
        apply(addStatus('battle_roar', {
          category: 'buff', stackGroup: 'battle_roar', stackOrder: 1, cleanseable: false, modifiers: [pct('maxHp', 0.1)],
        }, { name: '战斗咆哮', desc: '最大生命值提高 10%。' }), 45000, 'self'),
        { type: 'HEAL_SELF', maxHpPct: 0.1 },
      ],
    }),
  } satisfies Profile],
  [129, 'poison', active('施毒术', '使敌人中毒，持续损失生命值。', (_rank, addStatus) => ({
    mpCost: 5, castTimeMs: 800, cooldownMs: 9000,
    effects: [apply(dot(addStatus, 'poison', 2), 12000, 'enemy', 0.8)],
  }))],
  [137, 'critical_chance', passive('致命几率', '提高物理暴击率。', () => [pct('pCritRate', 0.2)])],
  [141, 'fighter_weapon_mastery', passive('战士武器精通', '提高物理攻击力。', (rank) => [flat('pAtk', 1 + rank * 0.6), pct('pAtk', 0.085)])],
  [142, 'fighter_armor_mastery', passive('战士护甲精通', '提高物理防御与法力恢复速度。学习高阶后，穿着轻甲还会提高闪避。', (rank) => [
    flat('pDef', 1 + rank * 0.65), pct('mpRegen', 0.1), ...(rank >= 4 ? [flat('evasion', 3, light)] : []),
  ])],
  [146, 'magic_resistance', passive('抗魔术', '提高魔法防御力。', (rank) => [flat('mDef', 1 + rank * 0.55)])],
  [147, 'knight_magic_resistance', passive('骑士抗魔', '提高魔法防御力。', (rank) => [flat('mDef', 2.1 + rank * 0.55)])],
  [153, 'shield_mastery', passive('精通盾技', '装备盾牌时提高物理防御力。', (rank) => [flat('pDef', 2 + rank, shield)])],
  [163, 'robe_casting', passive('咒语吟唱', '穿着法袍时提高施法速度。', () => [pct('castSpd', 0.25, robe)])],
  [168, 'attack_speed', passive('攻击加速', '提高攻击速度。', () => [pct('atkSpd', 0.05)])],
  [191, 'meditation', passive('精神凝聚', '提高法力恢复速度。', () => [flat('mpRegen', 0.65)])],
  [193, 'critical_power', passive('致命威力', '提高暴击伤害。', (rank) => [flat('critDamage', 0.08 + rank * 0.04)])],
  [198, 'evasion', passive('回避提升', '提高闪避。', () => [flat('evasion', 2)])],
  [205, 'dwarven_sword_blunt_mastery', passive('矮人剑钝精通', '使用剑或钝器时提高物理攻击力，钝器加成略高。', (rank) => [
    flat('pAtk', 2 + rank * 0.63, weapon(swords)), flat('pAtk', 2.15 + rank * 0.68, weapon(blunts)),
  ])],
  [208, 'bow_mastery', passive('弓术精通', '使用弓时提高物理攻击力。', (rank) => [flat('pAtk', 2.5 + rank * 0.55, weapon(bow))])],
  [209, 'dagger_mastery', passive('匕首精通', '使用匕首时提高物理攻击力。', (rank) => [flat('pAtk', 1.8 + rank * 0.65, weapon(['dagger']))])],
  [211, 'boost_hp', passive('生命强化', '提高最大生命值。', (rank) => [flat('maxHp', 12 + rank * 6)])],
  [212, 'quick_hp_recovery', passive('快速生命恢复', '提高生命恢复速度。', (rank) => [flat('hpRegen', 0.3 + rank * 0.16)])],
  [213, 'boost_mp', passive('魔力强化', '提高最大法力值。', (rank) => [flat('maxMp', 6 + rank * 4)])],
  [214, 'robe_mp_recovery', passive('魔力恢复术', '穿着法袍时提高法力恢复速度。', () => [pct('mpRegen', 0.24, robe)])],
  [216, 'polearm_mastery', passive('长戟精通', '使用长柄武器时提高物理攻击力。', (rank) => [flat('pAtk', 2 + rank * 0.64, weapon(['polearm']))])],
  [217, 'knight_sword_blunt_mastery', passive('骑士剑钝精通', '使用剑或钝器时提高物理攻击力。', (rank) => [flat('pAtk', 1.1 + rank * 0.55, weapon(swordsAndBlunts))])],
  [223, 'sting', active('要害刺击', '用剑、匕首或双剑刺击敌人，并有几率使其流血。', (rank, addStatus) => ({
    mpCost: 7 + Math.floor((rank - 1) / 3), castTimeMs: 500, cooldownMs: 7000,
    effects: [strike('physical', 9 + rank * 1.2, 1.16), apply(dot(addStatus, 'bleed', rank <= 6 ? 1 : 2), 10000, 'enemy', 0.72 + rank * 0.012)],
  }), { requiredWeaponTypes: edged })],
  [227, 'light_armor_mastery', passive('轻甲精通', '穿着轻甲时提高物理防御与闪避。', (rank) => [
    flat('pDef', 1.1 + rank * 0.62, light), flat('evasion', 2 + rank * 0.19, light),
  ])],
  [228, 'fast_spellcasting', passive('快速施法', '提高施法速度。', () => [pct('castSpd', 0.05)])],
  [229, 'fast_mp_recovery', passive('快速魔力恢复', '提高法力恢复速度。', (rank) => [flat('mpRegen', 0.26 + rank * 0.15)])],
  [231, 'heavy_armor_mastery', passive('重甲精通', '穿着重甲时提高物理防御力。', (rank) => [flat('pDef', 2 + rank * 0.75, heavy)])],
  [232, 'knight_heavy_armor_mastery', passive('骑士重甲精通', '穿着重甲时提高物理防御力。', (rank) => [flat('pDef', 4 + rank * 0.72, heavy)])],
  [233, 'scout_light_armor_mastery', passive('斥候轻甲精通', '穿着轻甲时提高物理防御与闪避。', (rank) => [
    flat('pDef', 1.5 + rank * 0.51, light), flat('evasion', 3.8 + rank * 0.22, light),
  ])],
  [234, 'caster_robe_mastery', passive('施法者法袍精通', '穿着法袍时提高物理防御力。', (rank) => [flat('pDef', 1 + rank * 0.54, robe)])],
  [235, 'healer_robe_mastery', passive('治疗者法袍精通', '穿着法袍时提高物理防御力。', (rank) => [flat('pDef', 1.6 + rank * 0.72, robe)])],
  [236, 'healer_light_armor_mastery', passive('治疗者轻甲精通', '穿着轻甲时提高物理防御、施法速度、攻击速度与法力恢复速度。', (rank) => [
    flat('pDef', 1.6 + rank * 0.64, light), pct('castSpd', 0.22, light), pct('atkSpd', 0.12, light), pct('mpRegen', 0.2, light),
  ])],
  [244, 'mystic_armor_mastery', passive('法师护甲精通', '提高物理防御力。', (rank) => [flat('pDef', 0.7 + rank * 0.6)])],
  [249, 'mystic_weapon_mastery', passive('法师武器精通', '提高物理攻击力与魔法攻击力。', (rank) => [
    flat('pAtk', 0.6 + rank * 0.52), flat('mAtk', 0.8 + rank * 0.75),
  ])],
  [255, 'power_smash', hit('能量破击', '聚集力量，用剑或钝器猛烈攻击敌人。', 'physical', 10, 1.18, 1.22, 6, 500, 4300, swordsAndBlunts)],
  [256, 'accuracy', toggle('精准目标', '开启时提高命中，持续消耗法力。', 'accuracy', () => [flat('accuracy', 3)])],
  [257, 'warrior_sword_blunt_mastery', passive('斗士剑钝精通', '使用剑或钝器时提高物理攻击力。', (rank) => [flat('pAtk', 1.7 + rank * 0.68, weapon(swordsAndBlunts))])],
  [312, 'vicious_stance', toggle('痛击之势', '开启时提高暴击伤害，持续消耗法力。', 'vicious_stance', (rank) => [flat('critDamage', 0.08 + rank * 0.045)])],
  [964, 'shillien_blessing', passive('席琳的庇护', '提高施法速度与法力恢复速度。', () => [flat('castSpd', 13), pct('mpRegen', 0.02)])],
  [1011, 'heal', heal('治愈术', '以治疗魔法恢复自身的生命值。', 17, 2.25, 0.9, 6, 1400, 6500)],
  [1012, 'cure_poison', cleanse('疗毒术', 'poison', 5, 700)],
  [1015, 'battle_heal', heal('急救术', '快速恢复自身的生命值，消耗较多法力。', 22, 2.65, 0.9, 10, 500, 4600)],
  [1040, 'shield', buff('保护盾', defenseDesc, 'physical_guard', 5, 60000, defense, 800, 0, '物理防御提升')],
  [1044, 'regeneration', buff('强愈术', '暂时提高自身的自然生命恢复速度。', 'regeneration', 6, 60000, () => [pct('hpRegen', 0.1)])],
  [1059, 'empower', buff('魔力催化', '暂时提高自身的魔法攻击力。', 'empower', 6, 60000, () => [pct('mAtk', 0.24)])],
  [1062, 'berserker_spirit', buff('狂战士魂', '暂时提高物理攻击力、魔法攻击力、攻击速度与施法速度，但降低物理防御力与魔法防御力。',
    'berserker_spirit', 7, 45000, () => [
      pct('pAtk', 0.05), pct('mAtk', 0.1), pct('atkSpd', 0.05), pct('castSpd', 0.05), pct('pDef', -0.05), pct('mDef', -0.1),
    ])],
  [1068, 'might', buff('力量强化', mightDesc, 'might', 5, 60000, might, 800, 0, '力量提升')],
  [1069, 'sleep', active('催眠术', '使敌人暂时沉睡，受到攻击伤害时会惊醒。', (rank, addStatus) => {
    const id = addStatus('sleep', {
      category: 'debuff', stackGroup: 'sleep', stackOrder: 1, resistStat: 'men', control: 'sleep', breakOnDamage: true,
    }, { name: '睡眠', desc: '暂时无法攻击或施放技能，受到攻击伤害时会惊醒。' });
    return {
      mpCost: 6 + Math.floor((rank - 1) / 3), castTimeMs: 1500, cooldownMs: 9000,
      effects: [apply(id, 4500, 'enemy', 0.69 + (rank - 1) * 0.02)],
    };
  })],
  [1077, 'focus', buff('弱点侦测', '暂时提高自身的物理暴击率。', 'focus', 5, 60000, () => [pct('pCritRate', 0.2)])],
  [1085, 'acumen', buff('灵活思绪', '暂时提高自身的施法速度。', 'acumen', 5, 60000, (rank) => [pct('castSpd', 0.15 + (rank - 1) * 0.08)])],
  [1087, 'agility', buff('敏捷术', '暂时提高自身的闪避。', 'agility', 5, 60000, () => [flat('evasion', 2)])],
  [1147, 'vampiric_touch', drain('吸血鬼之吻', 0.4, 8, 1100)],
  [1157, 'body_to_mind', active('心灵转换', '消耗自身生命值，恢复法力。', () => ({
    hpCost: 20, castTimeMs: 1100, cooldownMs: 9000, effects: [{ type: 'RESTORE_MP', flat: 14 }],
  }))],
  [1164, 'weakness', debuff('弱化术', '暂时降低敌人的物理攻击力。', 'weaken_attack', 4, 14000, (rank) => [pct('pAtk', -(0.09 + rank * 0.02))])],
  [1168, 'poison_curse', active('毒咒术', '使敌人中毒，持续损失生命值。', (rank, addStatus) => ({
    mpCost: 4 + rank, castTimeMs: 900, cooldownMs: 9000,
    effects: [apply(dot(addStatus, 'poison', rank), 12000, 'enemy', 0.72 + rank * 0.04)],
  }))],
  [1172, 'mind_burn', hit('精神燃烧', '对敌人造成魔法伤害。', 'magic', 8, 1.25, 1.18, 6, 600, 3500)],
  // 保留施法风格与原学习路线，只声明当前引擎实际结算的单体魔法伤害。
  [1175, 'aqua_swirl', hit('水漩涡', '以旋涡冲击单个敌人，造成魔法伤害。', 'magic', 10, 1.35, 1.22, 6, 800, 3200)],
  [1177, 'wind_strike', hit('狂风之击', '聚拢气流冲击单个敌人，造成魔法伤害。', 'magic', 3, 1.2, 1.08, 3, 650, 2300)],
  [1178, 'twister', hit('风漩术', '用旋转的风刃切击单个敌人，造成魔法伤害。', 'magic', 12, 1.55, 1.25, 7, 950, 3600)],
  [1181, 'flame_strike', hit('火焰狂袭', '以猛烈火焰冲击单个敌人，造成魔法伤害。', 'magic', 18, 2.5, 1.42, 10, 1200, 6800)],
  [1184, 'ice_bolt', hit('冰箭术', '凝聚冰箭射向单个敌人，造成魔法伤害。', 'magic', 4, 1.4, 1.1, 4, 800, 2800)],
  [1201, 'dryad_root', active('树精之足', '暂时束缚敌人，使其无法移动。', (rank, addStatus) => {
    const id = addStatus('root', {
      category: 'debuff', stackGroup: 'root', stackOrder: 1, resistStat: 'men', control: 'root',
    }, { name: '束缚', desc: '暂时无法移动，但仍能攻击和施放技能。' });
    return {
      mpCost: 5 + Math.floor((rank - 1) / 3), castTimeMs: 900, cooldownMs: 10000,
      effects: [apply(id, 6000, 'enemy', 0.74 + (rank - 1) * 0.015)],
    };
  })],
  [1206, 'wind_shackle', debuff('风之枷锁', '暂时降低敌人的攻击速度。', 'slow_attack', 4, 14000, (rank) => [pct('atkSpd', -(0.17 + (rank - 1) * 0.012))])],
  [1216, 'self_heal', heal('自我治愈', '施法恢复自身的生命值。', 14, 0, 0.65, 4, 1100, 6000)],
  [1220, 'blaze', hit('赤焰燃烧', '用迸发的火焰冲击单个敌人，造成魔法伤害。', 'magic', 11, 1.6, 1.24, 7, 850, 3400)],
  [1222, 'curse_chaos', debuff('混乱之咒', '暂时降低敌人的命中。', 'lower_accuracy', 4, 12000, () => [flat('accuracy', -6)])],
  [1264, 'solar_flare', hit('太阳闪光', '以耀眼的光芒冲击单个敌人，造成魔法伤害。', 'magic', 15, 2.3, 1.3, 8, 1000, 4500)],
  [1266, 'shadow_flare', hit('暗影闪光', '以暗影冲击单个敌人，造成魔法伤害。', 'magic', 16, 2.3, 1.3, 8, 1000, 4800)],
  [1268, 'vampiric_rage', buff('吸血怒击', '近战普通攻击命中时，将实际伤害的 6% 转化为生命值。', 'vampiric_rage', 6, 60000, () => [flat('lifeStealPct', 0.06)])],
  [1274, 'energy_bolt', hit('能量弹', '释放能量弹，对敌人造成魔法伤害。', 'magic', 5, 1.1, 1.06, 4, 700, 2600)],
];

// 逐项登记源 ID，禁用隐式兜底分类。组内技能共享同一种缺失的运行时语义。
export const skippedSkills = [
  ['multi_condition', '需同时满足指定武器和轻甲条件', [1559]],
  ['element', '依赖专项元素攻防，或以未纳入本批的冰系伤害与减速为主', [105, 1043, 1083, 1182, 1189, 1191, 1223]],
  ['movement', '依赖移动、射程、坐下、环境，或以位移限制/减速为主', [4, 102, 113, 148, 169, 171, 173, 195, 225, 226, 230, 1073, 1160, 1204]],
  ['race_target', '仅适用于指定怪物种族', [75, 1031]],
  ['summon', '召唤或直接作用于召唤兽', [25, 1111, 1126, 1127, 1128, 1144, 1145, 1146, 1225, 1226, 1227, 1228]],
  ['party_or_mmo', '依赖多目标仇恨、其他玩家、组队辅助、复活或尸体', [2, 15, 28, 1013, 1016, 1027, 1075, 1151]],
  ['economy_or_craft', '依赖开锁、生活生产、回收标签、结晶、负重或死亡惩罚', [27, 42, 150, 172, 194, 248, 254, 302, 444, 1257, 1320, 1321, 1322]],
  ['multi_target', '依赖范围攻击或同时对多个敌人生效', [245, 1167]],
  ['weapon_damage_resist', '只抵抗来自弓或弩的伤害', [112]],
  ['critical_defense', '需区分普通回避、物理技能回避与抗驱散', [111]],
  ['specific_status_resist', '需区分单独的毒、麻痹、精神异常和驱散抗性，不能泛化为全体异常抗性', [287, 1033, 1035, 1224]],
  ['cooldown_modifier', '需要按魔法技能类型缩短冷却', [164]],
  ['time_of_day', '需要昼夜判定', [294]],
  ['other_spell_modifier', '需要施法中断或对外部回蓝技能的专项修饰符', [285, 1078]],
] as const;
