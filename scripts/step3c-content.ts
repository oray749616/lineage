import type * as D from '../packages/game-data/src';

type Input<S extends { _input: unknown }> = S['_input'];
type Text = { name: string; desc: string };
type Localize = (id: string, name: string, desc: string) => string;
const id = (kind: string, slug: string) => `core:${kind}:${slug}`;
const itemId = (slug: string) => id('item', slug);

export function buildContent(currentJobs: readonly D.Job[], publishedText: Record<string, Text>) {
  const text = { ...publishedText };
  const localize: Localize = (key, name, desc) => {
    if (Object.hasOwn(text, key)) throw new Error(`重复文案：${key}`);
    text[key] = { name, desc };
    return key;
  };
  const equipment = buildEquipment(localize);
  const { quests, jobs, trialDrops } = buildQuests(localize, currentJobs, text);
  const world = buildWorld(localize, trialDrops);
  const economy = buildEconomy(localize, equipment.items, text);
  return { ...equipment, ...world, ...economy, quests, jobs, text };
}

function buildEquipment(localize: Localize) {
  type Item = Input<typeof D.ItemSchema>;
  const items: Item[] = [];
  const add = (slug: string, name: string, desc: string, row: Omit<Item, 'id'>) => {
    const key = localize(itemId(slug), name, desc);
    items.push({ id: key, ...row });
    return key;
  };
  const grades = ['NG', 'D', 'C'] as const;
  const flat = (stat: D.ModifierStat, value: number): D.ModifierEntry => ({ stat, op: 'flat', value });
  for (const [slug, name, sellPrice, detail] of [
    ['copper_ore', '铜矿石', 3, '矮人矿山出产的赤铜矿石'],
    ['iron_ore', '铁矿石', 7, '古鲁丁矿脉中的铁矿石'],
    ['soul_crystal_shard', '灵魂原晶', 12, '悲伤废墟地下的结晶碎片'],
    ['silver_ore', '银矿石', 16, '狄恩丘陵的含银矿石'],
    ['oriharukon_ore', '奥里哈鲁根矿石', 30, '高塔石基附近的稀有矿石'],
    ['bronze_ingot', '青铜锭', 12, '矮人工匠锻打入门兵器所用的锭材'],
    ['crafted_leather', '精制皮革', 20, '鞣制后可用于制作护具的皮革'],
    ['steel_ingot', '钢锭', 28, '经熔炼获得的坚韧钢材'],
    ['spirit_crystal', '灵力结晶', 36, '以原晶精炼出的半透明晶体'],
    ['mithril_ingot', '米索莉锭', 65, '精灵工坊常用的银白色锭材'],
    ['oriharukon_ingot', '奥里哈鲁根锭', 125, '流动着金色光泽的高阶锭材'],
    ['healing_herb', '疗伤草', 3, '精灵森林里可用来配制生命药水的草药'],
    ['mana_leaf', '魔力叶', 7, '黑暗森林里蕴藏魔力的草叶'],
    ['silver_sage', '银叶鼠尾草', 16, '狄恩丘陵的炼金药草'],
    ['moonlight_lotus', '月光莲', 30, '在克鲁玛沼泽开放的珍贵药材'],
    ['lotus_essence', '月莲精华', 45, '采药师从成熟月光莲花心收集的浓缩精华'],
    ['animal_pelt', '动物毛皮', 4, '可鞣制成皮革的狩猎所得'],
    ['beast_bone', '兽骨', 6, '来自野兽的坚硬骨材'],
    ['orc_amulet', '兽人护符', 10, '兽人部族的雕纹饰物'],
    ['spider_silk', '蛛丝', 18, '猎获蜘蛛后收取的韧丝'],
    ['undead_essence', '亡灵精华', 22, '亡灵消散后留下的幽冷残渣'],
    ['stakato_chitin', '司塔卡拓甲壳', 38, '司塔卡拓身上剥落的硬质甲片'],
    ['golem_core', '高仑核心', 55, '石偶胸腔内残留的晶核'],
  ] as const)
    add(slug, name, `${detail}。`, { category: 'material', sellPrice });
  for (const [type, slugs, names, weaponName] of [
    ['sword', ['short_sword', 'elven_long_sword', 'stormbringer'], ['短剑', '精灵长剑', '暴风之剑'], '单手剑'],
    ['two_hand_sword', ['broadsword_2h', 'claymore', 'berserker_blade'], ['阔刃大剑', '巨刃剑', '狂战士大剑'], '双手剑'],
    ['blunt', ['wooden_club', 'morning_star', 'war_axe'], ['木棒', '晨星锤', '战斧'], '单手钝器'],
    ['two_hand_blunt', ['heavy_mallet', 'titan_hammer', 'dwarven_war_hammer'], ['重木槌', '泰坦之锤', '矮人战锤'], '双手钝器'],
    ['dagger', ['iron_dagger', 'mithril_dagger', 'crystal_dagger'], ['铁匕首', '米索莉匕首', '水晶匕首'], '匕首'],
    ['bow', ['hunting_bow', 'elven_bow', 'eminence_bow'], ['猎弓', '精灵弓', '卓越弓'], '弓'],
    ['polearm', ['short_spear', 'glaive', 'orcish_poleaxe'], ['短矛', '战戟', '兽人长柄斧'], '长枪'],
    ['fist', ['leather_cestus', 'spiked_knuckles', 'chakram'], ['皮拳套', '尖刺指虎', '飞轮拳刃'], '拳套'],
    ['dual', ['squire_dual_swords', 'bastard_dual_swords', 'katana_dual_swords'], ['侍从双剑', '长刃双剑', '武士双刀'], '双刀'],
    ['staff', ['apprentice_staff', 'staff_of_life', 'homunkulus_staff'], ['学徒法杖', '生命之杖', '贤者法杖'], '法杖'],
  ] as const)
    grades.forEach((grade, t) => {
      const twoHanded = ['two_hand_sword', 'two_hand_blunt', 'bow', 'polearm', 'fist', 'dual'].includes(type);
      const power = (twoHanded ? [10, 28, 54] : [9, 26, 49])[t]!;
      const mods =
        type === 'staff'
          ? [flat('mAtk', [9, 26, 50][t]!), flat('pAtk', [4, 10, 18][t]!)]
          : [flat('pAtk', power)];
      if (type === 'dagger') mods.push(flat('pCritRate', [0.05, 0.07, 0.09][t]!), flat('atkSpd', [40, 70, 90][t]!));
      else if (type === 'bow') mods.push(flat('pCritRate', 0.02));
      if (type === 'blunt' || type === 'polearm') mods.push(flat('accuracy', 2));
      if (type === 'fist') mods.push(flat('atkSpd', 15));
      add(
        slugs[t]!,
        names[t]!,
        `${grade}级${weaponName}。${twoHanded ? '须同时占用双手。' : type === 'staff' ? '杖身能凝聚魔力。' : '可搭配盾牌。'}`,
        {
          category: 'weapon',
          sellPrice: [18, 100, 220][t]!,
          grade,
          equipSlot: 'weapon',
          weaponType: type,
          ...(twoHanded && { occupiesSlots: ['weapon', 'shield'] }),
          modifiers: mods,
        },
      );
    });
  const armorSets: Input<typeof D.ArmorSetSchema>[] = [];
  const suffixes: Record<string, [D.ItemEquipSlot, string]> = {
    helmet: ['helmet', '头盔'],
    helm: ['helmet', '皮盔'],
    circlet: ['helmet', '头冠'],
    breastplate: ['chest', '胸甲'],
    tunic: ['chest', '上衣'],
    shirt: ['chest', '皮甲'],
    armor: ['chest', '铠甲'],
    gaiters: ['legs', '胫甲'],
    leggings: ['legs', '护腿'],
    hose: ['legs', '长袜'],
    gloves: ['gloves', '手套'],
    gauntlets: ['gloves', '臂甲'],
    boots: ['boots', '靴'],
  };
  for (const [setSlug, prefix, label, t, armorType, pieces, shield] of [
    ['bronze_heavy', 'bronze', '青铜', 0, 'heavy', 'helmet breastplate gaiters boots', 'bronze_kite_shield'],
    ['leather_light', 'leather', '硬皮', 0, 'light', 'tunic leggings gloves boots', ''],
    ['devotion_robe', 'devotion', '奉献', 0, 'robe', 'circlet tunic hose gloves', ''],
    ['mithril_heavy', 'mithril', '米索莉', 1, 'heavy', 'helmet breastplate gaiters gauntlets boots', 'mithril_kite_shield'],
    ['manticore_light', 'manticore', '蝎尾狮', 1, 'light', 'helm shirt gaiters gloves boots', ''],
    ['knowledge_robe', 'knowledge', '知识', 1, 'robe', 'circlet tunic hose gloves boots', ''],
    ['composite_heavy', 'composite', '复合', 2, 'heavy', 'helmet armor gloves boots', 'composite_shield'],
    ['plated_leather_light', 'plated_leather', '金属板皮', 2, 'light', 'helm armor gaiters gloves boots', ''],
    ['karmian_robe', 'karmian', '卡勒米安', 2, 'robe', 'circlet tunic hose gloves boots', ''],
  ] as const) {
    const kindName = { heavy: '重甲', light: '轻甲', robe: '法袍' }[armorType];
    const setStat = { heavy: 'maxHp', light: 'evasion', robe: 'castSpd' } as const;
    const setName = `${label}${kindName}`;
    const grade = grades[t];
    const setId = localize(
      id('set', setSlug),
      `${setName}套装`,
      `穿齐${setName}部件${{ heavy: '提高生命上限', light: '提高闪避', robe: '加快施法' }[armorType]}。${shield ? '配上同套盾牌，还能提高物防和眩晕抗性。' : ''}`,
    );
    const requiredItemIds = pieces.split(' ').map((suffix) => {
      const [slot, partName] = suffixes[suffix]!;
      const full = setSlug === 'composite_heavy' && slot === 'chest';
      const ratio = armorType === 'heavy' ? 1 : armorType === 'light' ? 0.75 : 0.5;
      const weight = full ? 0.56 : slot === 'chest' ? 0.35 : slot === 'legs' ? 0.21 : 0.15;
      const defense = Math.max(1, Math.round([11, 24, 43][t]! * ratio * weight));
      return add(
        `${prefix}_${suffix}`,
        `${label}${partName}`,
        `${setName}的一件${partName}。${full ? '连体构造，同时覆盖躯干与双腿。' : ''}`,
        {
          category: 'armor',
          grade,
          armorType,
          armorSetId: setId,
          equipSlot: slot,
          ...(full && { occupiesSlots: ['chest', 'legs'] }),
          sellPrice: [12, 50, 110][t]!,
          modifiers: [flat('pDef', defense)],
        },
      );
    });
    const optionalShieldId = shield
      ? add(shield, `${label}盾`, `${setName}的配套盾牌，可与单手武器同用。`, {
          category: 'armor',
          grade,
          armorType: 'shield',
          armorSetId: setId,
          equipSlot: 'shield',
          sellPrice: [14, 55, 120][t]!,
          modifiers: [flat('pDef', [4, 9, 16][t]!)],
        })
      : undefined;
    armorSets.push({
      id: setId,
      grade,
      requiredItemIds,
      setModifiers: [flat(setStat[armorType], { heavy: [12, 30, 60], light: [1, 3, 5], robe: [10, 20, 30] }[armorType][t]!)],
      ...(optionalShieldId && {
        optionalShieldId,
        shieldModifiers: [flat('pDef', [2, 4, 7][t]!), flat('stunResist', [0.1, 0.15, 0.2][t]!)],
      }),
    });
  }
  for (const [slot, slugs, names] of [
    ['necklace', ['bone_necklace', 'elven_necklace', 'sealed_necklace'], ['白骨项链', '精灵项链', '封印项链']],
    ['earring', ['coral_earring', 'elven_earring', 'nassen_earring'], ['珊瑚耳环', '精灵耳环', '纳森耳环']],
    ['ring', ['bronze_ring', 'elven_ring', 'aquastone_ring'], ['青铜戒指', '精灵戒指', '水石戒指']],
  ] as const)
    grades.forEach((grade, t) =>
      add(slugs[t]!, names[t]!, `${grade}级饰品，用于抵御魔法伤害。`, {
        category: 'jewelry',
        grade,
        armorType: 'jewelry',
        equipSlot: slot,
        sellPrice: [10, 40, 90][t]!,
        modifiers: [flat('mDef', [2, 4, 8][t]! + Number(slot === 'necklace'))],
      }),
    );
  const potion = (
    slug: string,
    name: string,
    desc: string,
    price: number,
    consumableEffect: NonNullable<Item['consumableEffect']>,
  ) => add(slug, name, desc, { category: 'consumable', sellPrice: price, consumableEffect });
  for (const [index, prefix] of ['minor', 'medium', 'greater'].entries()) {
    const label = ['初级', '中级', '高级'][index];
    const hp = [45, 120, 260][index]!,
      mp = [28, 65, 130][index]!;
    potion(`${prefix}_hp_potion`, `${label}生命药水`, `饮用后恢复 ${hp} 点生命值。`, [3, 10, 24][index]!, {
      healHp: hp,
      cooldownMs: 4000,
    });
    potion(`${prefix}_mp_potion`, `${label}魔力药水`, `饮用后恢复 ${mp} 点法力值。`, [4, 12, 28][index]!, {
      restoreMp: mp,
      cooldownMs: 5000,
    });
  }
  potion('antidote_potion', '净化药水', '解除一项可净化的异常状态。', 6, { cleanseDebuffs: 1, cooldownMs: 5000 });
  potion('purifying_elixir', '纯净灵药', '最多解除两项可净化的异常状态，并恢复少量生命值。', 18, {
    healHp: 50,
    cleanseDebuffs: 2,
    cooldownMs: 6000,
  });
  const statuses: Input<typeof D.StatusEffectSchema>[] = [];
  for (const [slug, name, drug, title, stats, value, desc] of [
    ['haste', '疾风药效', 'haste_potion', '疾风药水', ['atkSpd'], 0.12, '攻击速度提高 12%'],
    ['acumen', '魔力加速药效', 'acumen_potion', '灵思药水', ['castSpd'], 0.15, '施法速度提高 15%'],
    ['valor', '勇武药效', 'valor_elixir', '勇武药剂', ['pAtk', 'mAtk'], 0.1, '物理和魔法攻击力提高 10%'],
  ] as const) {
    const key = localize(id('status', `potion_${slug}`), name, `${desc}。`);
    statuses.push({
      id: key,
      category: 'buff',
      stackGroup: `potion_${slug}`,
      stackOrder: 1,
      cleanseable: false,
      modifiers: stats.map((stat) => ({ stat, op: 'addPct', value })),
    });
    potion(drug, title, `${desc}，持续一分钟。`, slug === 'valor' ? 30 : 12, {
      applyStatusId: key,
      statusDurationMs: 60000,
      cooldownMs: 10000,
    });
  }
  grades.forEach((grade, t) => {
    for (const category of ['soulshot', 'spiritshot'] as const) {
      const magic = category === 'spiritshot';
      add(
        `${category}_${grade.toLowerCase()}`,
        `${grade}级${magic ? '祝福魔灵弹' : '灵魂弹'}`,
        `配合同品级武器，${magic ? '加强魔法伤害，并加快法术读条' : '加强物理攻击的伤害'}。`,
        {
          category,
          sellPrice: t + 1,
          grade,
          shotPower: {
            damageMult: t === 0 ? 1.8 : 2,
            consumePerAttack: 1,
            ...(magic && { castSpdAddPct: [0.35, 0.4, 0.45][t] }),
          },
        },
      );
    }
  });
  for (const [slug, name] of [
    ['quest_mark_fighter_t1', '勇气徽记'],
    ['quest_mark_mystic_t1', '灵识徽记'],
    ['quest_mark_dwarf_craft', '工坊印记'],
    ['quest_mark_fighter_t2', '征战勋记'],
    ['quest_mark_mystic_t2', '奥术勋记'],
    ['quest_mimir_elixir_shard', '米密尔灵药碎片'],
  ])
    add(slug!, name!, `试炼中收取的${name}，可作为交付凭证。`, { category: 'quest', sellPrice: 0 });
  return { items, armorSets, statuses };
}

function huntingXp(level: number, multiplier: number): number {
  return Math.max(1, Math.round((0.96 + 0.032 * level + 0.00312 * level ** 2) * multiplier));
}

function buildWorld(localize: Localize, trialDrops: ReadonlyMap<string, ReadonlySet<string>>) {
  type Effect = Input<typeof D.CombatSkillEffectSchema>;
  type Rank = Omit<Input<typeof D.CombatSkillLevelSchema>, 'level'>;
  const hit = (magic = false, power = 0, ratio = 1): Effect => ({
    type: 'DEAL_DAMAGE',
    damageType: magic ? 'magic' : 'physical',
    scalingStat: magic ? 'mAtk' : 'pAtk',
    power,
    ratio,
  });
  const apply = (slug: string, chance: number, durationMs: number, target: 'enemy' | 'self' = 'enemy'): Effect => ({
    type: 'APPLY_STATUS',
    statusId: id('status', slug),
    target,
    chance,
    durationMs,
  });
  const skill = (slug: string) => id('cskill', `monster_${slug}`);
  const combatSkills: Input<typeof D.CombatSkillSchema>[] = [];
  const define = (slug: string, name: string, desc: string, ranks: [Rank, ...Rank[]], kind: 'active' | 'buff' = 'active') => {
    const [first, ...rest] = ranks;
    combatSkills.push({
      id: localize(skill(slug), name, desc),
      kind,
      requiresShield: false,
      levels: [{ level: 1, ...first }, ...rest.map((rank, i) => ({ level: i + 2, ...rank }))],
    });
  };
  const rank = (mpCost: number, cooldownMs: number, ...effects: Effect[]): Rank => ({ mpCost, cooldownMs, effects });
  define('strike', '野性攻击', '以利齿、爪牙或手中兵器进行普通物理攻击。', [rank(0, 0, hit())]);
  define('heavy_smash', '猛力重击', '集中力量重击，造成物理伤害。', [
    rank(6, 6000, hit(false, 4, 1.18)),
    rank(10, 6000, hit(false, 8, 1.24)),
    rank(14, 6000, hit(false, 14, 1.3)),
  ]);
  define('magic_bolt', '魔力飞弹', '投出一束魔力，对敌人造成魔法伤害。', [
    rank(6, 4500, hit(true, 3, 1.1)),
    rank(10, 4500, hit(true, 7, 1.18)),
    rank(14, 4500, hit(true, 12, 1.25)),
  ]);
  define('venom_bite', '毒袭', '以毒素侵袭目标，造成物理伤害并有几率使其中毒。', [
    rank(5, 8000, hit(), apply('poison_rank_1', 0.65, 10000)),
    rank(8, 8000, hit(), apply('poison_rank_2', 0.7, 12000)),
    rank(12, 8000, hit(), apply('poison_rank_3', 0.75, 12000)),
  ]);
  define('rending_claw', '撕裂', '划破敌人的护甲，有几率使目标流血。', [
    rank(5, 9000, hit(), apply('bleed_rank_1', 0.65, 10000)),
    rank(9, 9000, hit(), apply('bleed_rank_2', 0.7, 10000)),
  ]);
  define('stun_slam', '震荡冲击', '发起猛烈撞击，有几率令敌人眩晕。', [
    rank(6, 11000, hit(), apply('stun', 0.45, 2000)),
    rank(10, 11000, hit(), apply('stun', 0.55, 2400)),
  ]);
  define('curse_weaken', '衰弱之咒', '诅咒敌人，有几率降低其物理攻击力。', [
    rank(6, 14000, apply('weaken_attack_rank_1', 0.65, 12000)),
    rank(10, 14000, apply('weaken_attack_rank_3', 0.7, 12000)),
  ]);
  define(
    'battle_howl',
    '战斗咆声',
    '发出战吼，暂时提高自身物理攻击力。',
    [rank(6, 24000, apply('might_rank_1', 1, 20000, 'self')), rank(9, 24000, apply('might_rank_2', 1, 20000, 'self'))],
    'buff',
  );
  define(
    'stone_shell',
    '岩石外壳',
    '凝聚岩层保护自身，暂时提高物理防御力。',
    [
      rank(6, 24000, apply('physical_guard_rank_1', 1, 20000, 'self')),
      rank(9, 24000, apply('physical_guard_rank_2', 1, 20000, 'self')),
    ],
    'buff',
  );
  // 数字仅用于与 H5 源表核名；包内、存档和任务引用均使用独立的可读 ID。
  type Spawn = readonly [number, string, string, number, string, string, boolean?]; // npc, slug, 中文名, 本地等级, 战利品, 招式:等级, 小首领
  const areas: readonly [string, string, number, string, readonly Spawn[]][] = [
    [
      'talking_island',
      '说话之岛',
      1,
      '港口外的草甸适合刚拿起武器的冒险者。',
      [
        [18003, 'keltir', '尼比特狐狗', 1, 'animal_pelt', ''],
        [20001, 'gremlin', '葛林', 2, 'beast_bone', ''],
        [20456, 'gray_wolf', '灰狼', 3, 'animal_pelt', ''],
      ],
    ],
    [
      'elven_forest',
      '精灵森林',
      1,
      '精灵村旁林木葱郁，疗伤草生长在树根之间。',
      [
        [20529, 'young_brown_keltir', '幼棕狐狗', 1, 'animal_pelt', ''],
        [20468, 'kaboo_orc', '卡布兽人', 6, 'orc_amulet', 'battle_howl:1'],
        [20336, 'green_dryad', '绿色树精', 8, 'healing_herb', 'magic_bolt:1'],
      ],
    ],
    [
      'dark_forest',
      '黑暗森林',
      1,
      '幽暗树影下藏着狼群，也生长着酿制魔力药水的草叶。',
      [
        [20530, 'young_red_keltir', '幼红狐狗', 1, 'animal_pelt', ''],
        [20318, 'black_wolf', '黑毛野狼', 5, 'animal_pelt', 'rending_claw:1'],
        [20386, 'balor_orc_fighter', '贝尔勒兽人斗士', 9, 'orc_amulet', 'heavy_smash:1'],
      ],
    ],
    [
      'dwarven_mines',
      '矮人矿山外围',
      1,
      '矮人村的矿道通向露天铜矿，盗墓者在坑口附近出没。',
      [
        [20334, 'scavenger_gremlin', '食腐葛林', 1, 'beast_bone', ''],
        [20319, 'goblin_tomb_raider', '盗墓哥布林', 5, 'iron_ore', 'heavy_smash:1'],
        [20477, 'kasha_gray_wolf', '卡沙灰狼', 7, 'animal_pelt', 'rending_claw:1'],
      ],
    ],
    [
      'gludio_territory',
      '古鲁丁领地',
      10,
      '古鲁丁商路穿过铁矿带，蜥蜴人常在路边扎营。',
      [
        [20132, 'werewolf', '狼人', 10, 'animal_pelt', 'rending_claw:1'],
        [20093, 'orc_fighter', '兽人斗士', 11, 'orc_amulet', 'heavy_smash:1 battle_howl:1'],
        [20346, 'dark_stone_golem', '黑暗石高仑', 13, 'golem_core', 'stone_shell:1 stun_slam:1'],
        [20024, 'langk_lizardman_warrior', '朗克蜥蜴人战士', 16, 'beast_bone', 'heavy_smash:1 battle_howl:1', true],
      ],
    ],
    [
      'ruins_of_agony',
      '悲伤废墟',
      15,
      '断壁之间游荡着不死者，蛛网封住了荒废的巷道。',
      [
        [20100, 'skeleton_bowman', '骷髅弓箭手', 14, 'undead_essence', 'heavy_smash:1'],
        [20015, 'marsh_zombie', '沼泽僵尸', 15, 'undead_essence', 'venom_bite:1'],
        [20038, 'giant_poison_spider', '巨大毒蜘蛛', 18, 'spider_silk', 'venom_bite:1 curse_weaken:1'],
        [20042, 'skeleton_tracker_leader', '骷髅搜查兵队长', 19, 'undead_essence', 'heavy_smash:1 rending_claw:1', true],
      ],
    ],
    [
      'dion_hills',
      '狄恩丘陵',
      21,
      '狄恩城外丘陵起伏，巡逻兵把守着通往药草地的小径。',
      [
        [20203, 'dion_grizzly', '狄恩灰熊', 20, 'animal_pelt', 'heavy_smash:2'],
        [20223, 'mandragora_sprout', '曼陀罗草新芽', 22, 'silver_sage', 'magic_bolt:2 venom_bite:2'],
        [20224, 'ol_mahum_patrol', '豺狼巡逻兵', 24, 'beast_bone', 'heavy_smash:2 battle_howl:1'],
        [20066, 'ol_mahum_officer', '豺狼军官', 26, 'animal_pelt', 'heavy_smash:2 stun_slam:1 battle_howl:2', true],
      ],
    ],
    [
      'execution_grounds',
      '处刑场',
      28,
      '废弃的刑架仍立在山坡上，怨灵徘徊不去。',
      [
        [20197, 'specter', '幽魂', 27, 'undead_essence', 'magic_bolt:2 curse_weaken:2'],
        [20200, 'strain', '倦灵', 29, 'undead_essence', 'rending_claw:2 curse_weaken:2'],
        [20201, 'ghoul', '食尸鬼', 31, 'undead_essence', 'venom_bite:2 heavy_smash:2'],
        [20202, 'dead_seeker', '死亡追踪者', 33, 'undead_essence', 'magic_bolt:3 rending_claw:2 stun_slam:2', true],
      ],
    ],
    [
      'cruma_marshlands',
      '克鲁玛沼泽',
      33,
      '高塔倒映在湿地的浅水中，司塔卡拓筑巢其间。',
      [
        [20230, 'marsh_stakato_worker', '沼泽司塔卡拓工人', 32, 'stakato_chitin', 'venom_bite:3'],
        [20232, 'marsh_stakato_soldier', '沼泽司塔卡拓士兵', 34, 'stakato_chitin', 'heavy_smash:3 rending_claw:2'],
        [20233, 'marsh_spider', '沼泽蜘蛛', 35, 'spider_silk', 'venom_bite:3 curse_weaken:2'],
        [20304, 'marsh_stakato_queen', '沼泽司塔卡拓女王', 36, 'stakato_chitin', 'venom_bite:3 magic_bolt:3 stun_slam:2', true],
      ],
    ],
    [
      'cruma_tower_outskirts',
      '克鲁玛高塔外围',
      38,
      '古代巨人的残垣之下，守卫高塔的造物仍在运转。',
      [
        [20149, 'iron_golem', '钢铁高仑', 38, 'golem_core', 'heavy_smash:3 stone_shell:2'],
        [20785, 'tashaba_lizardman_shaman', '塔沙巴蜥蜴人咒术士', 39, 'beast_bone', 'magic_bolt:3 curse_weaken:2'],
        [20213, 'porta', '破塔', 40, 'golem_core', 'heavy_smash:3 stun_slam:2 stone_shell:2', true],
      ],
    ],
  ];
  const zones: D.Zone[] = [],
    sources: { npcId: number; name: string }[] = [];
  const monsters: Input<typeof D.MonsterSchema>[] = [],
    dropTables: Input<typeof D.DropTableSchema>[] = [];
  for (const [area, areaName, recommendedLevel, lore, spawns] of areas) {
    const zoneId = localize(id('zone', area), areaName, lore);
    zones.push({ id: zoneId, recommendedLevel });
    for (const [npcId, slug, name, L, trophy, moves, isBoss = false] of spawns) {
      sources.push({ npcId, name });
      const monsterId = localize(
        id('monster', slug),
        name,
        `${areaName}的${isBoss ? '区域首领' : '野外怪物'}。${moves.includes('venom') ? '当心它发动毒袭。' : moves.includes('magic') ? '能释放魔力飞弹。' : moves.includes('rending') ? '它的撕裂攻击可能导致流血。' : moves.includes('stone_shell') ? '能强化自身的岩石外壳。' : moves.includes('heavy') ? '会突然发起重击。' : moves.includes('howl') ? '会用战吼强化攻击。' : '以普通攻击迎敌。'}`,
      );
      const extra = moves
        ? moves.split(' ').map((move) => {
            const [slug, level] = move.split(':');
            return { skillId: skill(slug!), skillLevel: Number(level), weight: 35 };
          })
        : [];
      const tank = moves.includes('stone_shell');
      const caster = moves.includes('magic_bolt');
      const scale = (base: number, boss: number, archetype = 1) => Math.round(base * (isBoss ? boss : 1) * archetype);
      const atk = 3.5 + 1.4 * L + 0.012 * L ** 2,
        defense = 3 + 1.15 * L + 0.01 * L ** 2;
      const gold = Math.max(1, scale(0.75 + 0.4 * L + 0.02 * L ** 2, 2.2)),
        stat = Math.round(14 + 0.48 * (L - 1));
      const dropTableId = id('drop', slug);
      monsters.push({
        id: monsterId,
        zoneId,
        combatLevel: L,
        isBoss,
        primaryStats: {
          str: stat,
          dex: stat,
          con: stat + Number(tank) * 4,
          int: stat - 4 + Number(caster) * 4,
          wit: stat - 4,
          men: stat - 4,
        },
        stats: {
          maxHp: scale(32 + 6 * L + 0.28 * L ** 2, 1.75),
          maxMp: extra.length ? 25 + 4 * L : 0,
          pAtk: L === 1 && !isBoss ? 2 : scale(atk, 1.22),
          mAtk: scale(3 + 1.35 * L + 0.012 * L ** 2, 1.22, caster ? 1.12 : 1),
          pDef: scale(defense, 1.18, tank ? 1.12 : 1),
          mDef: scale(3 + 1.9 * L + 0.036 * L ** 2, 1.18),
          atkSpd: L === 1 && !isBoss ? 240 : 260 + Math.round(1.4 * (L - 1)),
          castSpd: 300 + L,
        },
        skills: [{ skillId: skill('strike'), skillLevel: 1, weight: 65 }, ...extra],
        dropTableId,
        xpReward: huntingXp(L, isBoss ? 2.1 : 1),
        spReward: Math.max(1, scale(0.6 + 0.04 * L, 2)),
        goldRange: [gold, Math.max(gold + 1, Math.round(gold * 1.55))],
      });
      const prize =
        L < 20
          ? ['bronze_boots', 'iron_dagger', 'coral_earring']
          : L < 38
            ? ['elven_ring', 'manticore_gloves', 'morning_star']
            : ['karmian_gloves', 'aquastone_ring', 'war_axe'];
      const entry = (itemId: string | null, weight: number, maxQty = 1) => ({ itemId, weight, minQty: 1, maxQty });
      const material = L < 10 ? 'copper_ore' : L < 20 ? 'soul_crystal_shard' : L < 32 ? 'silver_ore' : 'oriharukon_ore';
      dropTables.push({
        id: dropTableId,
        rolls: 2,
        entries: [
          entry(null, 22),
          entry(itemId(trophy), 24, 2),
          entry(itemId(material), 18),
          entry(itemId(`${L < 20 ? 'minor' : L < 36 ? 'medium' : 'greater'}_${caster ? 'mp' : 'hp'}_potion`), 7),
          entry(itemId(prize[npcId % 3]!), isBoss ? 3 : 1),
          ...[...(trialDrops.get(monsterId) ?? [])].map((token) => entry(token, 40)),
        ],
      });
    }
  }
  return { zones, sources, monsters, dropTables, combatSkills };
}

function buildEconomy(localize: Localize, items: readonly Input<typeof D.ItemSchema>[], text: Record<string, Text>) {
  const gatheringActions: Input<typeof D.GatheringActionSchema>[] = [];
  const craftingRecipes: Input<typeof D.CraftingRecipeSchema>[] = [];
  const shops: Input<typeof D.ShopSchema>[] = [];
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const [slug, output, zone, level, interval, xp, qty] of [
    ['mine_copper_ore', 'copper_ore', 'dwarven_mines', 1, 2600, 72, 1],
    ['mine_iron_ore', 'iron_ore', 'gludio_territory', 10, 3000, 136, 1],
    ['mine_soul_shard', 'soul_crystal_shard', 'ruins_of_agony', 15, 3200, 192, 1],
    ['mine_silver_ore', 'silver_ore', 'dion_hills', 20, 3400, 272, 1],
    ['mine_oriharukon_ore', 'oriharukon_ore', 'cruma_tower_outskirts', 30, 3800, 440, 1],
    ['mine_tower_vein', 'oriharukon_ore', 'cruma_tower_outskirts', 40, 4300, 700, 2],
    ['gather_healing_herb', 'healing_herb', 'elven_forest', 1, 2500, 72, 1],
    ['gather_mana_leaf', 'mana_leaf', 'dark_forest', 5, 2800, 104, 1],
    ['gather_silver_sage', 'silver_sage', 'dion_hills', 20, 3300, 272, 1],
    ['gather_moonlight_lotus', 'moonlight_lotus', 'cruma_marshlands', 30, 3700, 440, 1],
    ['gather_lotus_essence', 'lotus_essence', 'cruma_marshlands', 40, 4200, 700, 1],
  ] as const) {
    const mining = slug.startsWith('mine_');
    const verb = mining ? '开采' : '采集';
    const outputItemId = itemId(output);
    const zoneId = id('zone', zone);
    const name = text[outputItemId]!.name;
    const label = slug === 'mine_tower_vein' ? '开采高塔富矿脉' : verb + name;
    gatheringActions.push({
      id: localize(id('action', slug), label, `在${text[zoneId]!.name}${verb}${name}，每次获得 ${qty} 份。`),
      skillId: mining ? 'core:skill:mining' : 'core:skill:herbalism',
      zoneId,
      requiredLevel: level,
      baseIntervalMs: interval,
      xpReward: xp,
      outputItemId,
      outputQty: qty,
    });
  }
  function recipe(
    output: string,
    level: number,
    qty: number,
    ingredients: readonly (readonly [string, number])[],
    verb: string,
    alchemy = false,
  ) {
    const outputItemId = itemId(output),
      name = text[outputItemId]!.name;
    const rows = ingredients.map(([slug, qty]) => ({ itemId: itemId(slug), qty }));
    const [first, ...rest] = rows;
    if (!first) throw new Error(`空配方：${output}`);
    // 以原料卖价为下界。即使玩家逐级买料加工，成品回收价也不能凭空造币。
    const rawValue = rows.reduce((v, row) => v + byId.get(row.itemId)!.sellPrice * row.qty, 0);
    const fee = Math.max(0, byId.get(outputItemId)!.sellPrice * qty - rawValue);
    const inputs = rows.map((r) => `${text[r.itemId]!.name}×${r.qty}`).join('、');
    craftingRecipes.push({
      id: localize(id('recipe', output), verb + name, `以${inputs}${verb}${name}，每批产出 ${qty} 份。`),
      skillId: alchemy ? 'core:skill:alchemy' : 'core:skill:smithing',
      requiredLevel: level,
      baseIntervalMs: 2000 + level * 50,
      xpReward: 72 + level * 12,
      goldCost: fee,
      inputs: [first, ...rest],
      outputItemId,
      outputQty: qty,
    });
  }
  for (const [output, lv, raw, qty] of [
    ['bronze_ingot', 1, 'copper_ore', 4],
    ['crafted_leather', 4, 'animal_pelt', 5],
    ['steel_ingot', 10, 'iron_ore', 4],
    ['spirit_crystal', 15, 'soul_crystal_shard', 3],
    ['mithril_ingot', 20, 'silver_ore', 5],
    ['oriharukon_ingot', 30, 'oriharukon_ore', 5],
  ] as const)
    recipe(output, lv, 1, [[raw, qty]], output === 'crafted_leather' ? '鞣制' : '精炼');
  for (const [grade, lv, batch, raw, qty] of [
    ['ng', 1, 25, 'bronze_ingot', 3],
    ['d', 20, 30, 'steel_ingot', 3],
    ['c', 40, 40, 'oriharukon_ingot', 1],
  ] as const) {
    recipe(`soulshot_${grade}`, lv, batch, [[raw, qty]], '压制');
    recipe(
      `spiritshot_${grade}`,
      lv,
      batch,
      [
        [raw, qty],
        [grade === 'ng' ? 'beast_bone' : 'spirit_crystal', 1],
      ],
      '灌注',
    );
  }
  for (const [output, lv, raw, qty] of [
    ['short_sword', 1, 'bronze_ingot', 2],
    ['bronze_kite_shield', 3, 'bronze_ingot', 2],
    ['bronze_breastplate', 5, 'bronze_ingot', 2],
    ['leather_tunic', 6, 'crafted_leather', 2],
    ['devotion_tunic', 8, 'spider_silk', 2],
    ['bronze_ring', 4, 'bronze_ingot', 1],
    ['elven_long_sword', 20, 'mithril_ingot', 2],
    ['mithril_breastplate', 20, 'mithril_ingot', 2],
    ['mithril_kite_shield', 20, 'mithril_ingot', 1],
    ['manticore_shirt', 22, 'crafted_leather', 3],
    ['knowledge_tunic', 22, 'spider_silk', 3],
    ['elven_ring', 24, 'mithril_ingot', 1],
    ['stormbringer', 40, 'oriharukon_ingot', 2],
    ['composite_armor', 40, 'oriharukon_ingot', 2],
    ['composite_shield', 40, 'oriharukon_ingot', 1],
    ['karmian_tunic', 40, 'spider_silk', 7],
    ['aquastone_ring', 40, 'spirit_crystal', 3],
  ] as const)
    recipe(output, lv, 1, [[raw, qty]], '制作');
  for (const [output, lv, inputs] of [
    ['minor_hp_potion', 1, [['healing_herb', 1]]],
    ['minor_mp_potion', 5, [['mana_leaf', 1]]],
    [
      'medium_hp_potion',
      20,
      [
        ['healing_herb', 2],
        ['silver_sage', 1],
      ],
    ],
    [
      'medium_mp_potion',
      22,
      [
        ['mana_leaf', 2],
        ['silver_sage', 1],
      ],
    ],
    [
      'greater_hp_potion',
      32,
      [
        ['healing_herb', 3],
        ['moonlight_lotus', 1],
      ],
    ],
    [
      'greater_mp_potion',
      35,
      [
        ['mana_leaf', 3],
        ['moonlight_lotus', 1],
      ],
    ],
    [
      'antidote_potion',
      8,
      [
        ['healing_herb', 2],
        ['mana_leaf', 1],
      ],
    ],
    [
      'purifying_elixir',
      26,
      [
        ['silver_sage', 1],
        ['healing_herb', 2],
      ],
    ],
    [
      'haste_potion',
      14,
      [
        ['mana_leaf', 2],
        ['healing_herb', 1],
      ],
    ],
    ['acumen_potion', 16, [['mana_leaf', 3]]],
    [
      'valor_elixir',
      30,
      [
        ['moonlight_lotus', 1],
        ['silver_sage', 1],
      ],
    ],
  ] as const)
    recipe(output, lv, 1, inputs, '调配', true);
  // 高级药材也可浓缩为批量补给。
  const essence = itemId('lotus_essence');
  craftingRecipes.push({
    id: localize(id('recipe', 'lotus_mana_distillate'), '蒸馏月莲精华', '以一份月莲精华与四片魔力叶调配两瓶高级魔力药水。'),
    skillId: 'core:skill:alchemy',
    requiredLevel: 40,
    baseIntervalMs: 4200,
    xpReward: 720,
    inputs: [
      { itemId: essence, qty: 1 },
      { itemId: itemId('mana_leaf'), qty: 4 },
    ],
    outputItemId: itemId('greater_mp_potion'),
    outputQty: 2,
    goldCost: 0,
  });
  type Listing = Input<typeof D.ShopListingSchema>;
  const listing = (slug: string, level = 1, bundleQty = 1): Listing => {
    const it = byId.get(itemId(slug))!;
    const minLevel = it.grade === 'C' ? 40 : it.grade === 'D' ? 20 : level;
    return {
      itemId: it.id,
      bundleQty,
      buyPrice: Math.max(1, it.sellPrice * 3 * bundleQty),
      unlockConditions: minLevel > 1 ? [{ type: 'CHARACTER_LEVEL', minLevel }] : [],
    };
  };
  function shop(slug: string, name: string, desc: string, zone: string, category: D.Shop['category'], rows: Listing[]) {
    const [first, ...rest] = rows;
    if (!first) throw new Error(`空商店：${slug}`);
    shops.push({ id: localize(id('shop', slug), name, desc), zoneId: id('zone', zone), category, listings: [first, ...rest] });
  }
  shop('talking_island_general', '说话之岛杂货铺', '港口药师出售基础药剂和整束蛋弹。', 'talking_island', 'general', [
    ...[
      'minor_hp_potion',
      'minor_mp_potion',
      'antidote_potion',
      'haste_potion',
      'acumen_potion',
      'medium_hp_potion',
      'medium_mp_potion',
    ].map((s) => listing(s)),
    ...['soulshot_ng', 'spiritshot_ng', 'soulshot_d', 'spiritshot_d'].map((s) => listing(s, 1, 25)),
  ]);
  shop('cruma_supply_general', '克鲁玛补给站', '供应沼泽远征所需的药剂和蛋弹。', 'cruma_marshlands', 'general', [
    ...[
      'medium_hp_potion',
      'medium_mp_potion',
      'greater_hp_potion',
      'greater_mp_potion',
      'purifying_elixir',
      'valor_elixir',
    ].map((s) => listing(s)),
    ...['soulshot_d', 'spiritshot_d', 'soulshot_c', 'spiritshot_c'].map((s) => listing(s, 1, 50)),
  ]);
  const equipment = items.filter((it) => it.equipSlot);
  shop(
    'gludio_equipment',
    '古鲁丁武具行',
    '出售无等级武器、防具、盾牌和饰品。',
    'gludio_territory',
    'equipment',
    equipment.filter((it) => it.grade === 'NG').map((it) => listing(it.id.split(':')[2]!)),
  );
  shop(
    'dion_equipment',
    '狄恩兵装库',
    '为达到二十级或四十级的冒险者供应对应品级的装备。',
    'dion_hills',
    'equipment',
    equipment.filter((it) => it.grade !== 'NG').map((it) => listing(it.id.split(':')[2]!)),
  );
  shop('dwarven_crafting', '矮人工坊材料柜', '出售锻造所需的矿石、锭材和狩猎材料。', 'dwarven_mines', 'crafting', [
    listing('copper_ore'),
    listing('iron_ore', 10),
    listing('animal_pelt'),
    listing('beast_bone'),
    listing('bronze_ingot'),
    listing('soul_crystal_shard', 15),
  ]);
  shop('elven_herbal_crafting', '精灵药草商', '在森林小径旁出售药材与结晶。', 'elven_forest', 'crafting', [
    listing('healing_herb'),
    listing('mana_leaf', 5),
    listing('silver_sage', 20),
    listing('spirit_crystal', 20),
  ]);
  return { gatheringActions, craftingRecipes, shops };
}

function buildQuests(localize: Localize, currentJobs: readonly D.Job[], text: Record<string, Text>) {
  type Objective = Input<typeof D.QuestSchema>['objectives'][number];
  type Objectives = [Objective, ...Objective[]];
  const quests: Input<typeof D.QuestSchema>[] = [];
  const trialDrops = new Map<string, Set<string>>();
  const kill = (slug: string, qty: number, legacyIndex = 0): Objective => ({
    id: id('objective', `kill_${slug}`), legacyIndex, type: 'KILL_MONSTER', monsterId: id('monster', slug), qty,
  });
  const collect = (slug: string, qty: number, consumeOnTurnIn = true): Objective => ({
    id: id('objective', `collect_${slug}`), legacyIndex: 1,
    type: 'COLLECT_ITEM',
    itemId: itemId(slug),
    qty,
    consumeOnTurnIn,
  });
  const craft = (slug: string, legacyIndex: number): Objective => ({
    id: id('objective', `craft_${slug}`), legacyIndex, type: 'CRAFT_ITEM', itemId: itemId(slug), qty: 1,
  });
  function drop(mob: string, token: string) {
    const key = id('monster', mob);
    const set = trialDrops.get(key) ?? new Set<string>();
    set.add(itemId(token));
    trialDrops.set(key, set);
  }
  const trials = {
    human_fighter: ['护卫的誓言', 'orc_fighter', '兽人斗士'],
    human_mystic: ['神殿的烛火', 'marsh_zombie', '沼泽僵尸'],
    elven_fighter: ['银叶之誓', 'skeleton_bowman', '骷髅弓箭手'],
    elven_mystic: ['母树的低语', 'green_dryad', '绿色树精'],
    dark_elf_fighter: ['深渊之刃', 'werewolf', '狼人'],
    dark_elf_mystic: ['席琳的祷词', 'marsh_zombie', '沼泽僵尸'],
    dwarven_fighter: ['熔炉前的考验', 'dark_stone_golem', '黑暗石高仑'],
    warrior: ['斗士的决意', 'marsh_stakato_soldier', '沼泽司塔卡拓士兵'],
    knight: ['守护者之盾', 'iron_golem', '钢铁高仑'],
    rogue: ['无声的足迹', 'ghoul', '食尸鬼'],
    wizard: ['象牙塔的来信', 'tashaba_lizardman_shaman', '塔沙巴蜥蜴人咒术士'],
    cleric: ['巡礼者的灯火', 'marsh_spider', '沼泽蜘蛛'],
    elven_knight: ['伊娃的守卫', 'marsh_stakato_soldier', '沼泽司塔卡拓士兵'],
    elven_scout: ['巡林者的追迹', 'ghoul', '食尸鬼'],
    elven_wizard: ['水与风的共鸣', 'marsh_spider', '沼泽蜘蛛'],
    oracle: ['湖畔的启示', 'marsh_stakato_worker', '沼泽司塔卡拓工人'],
    palus_knight: ['黑盾的印记', 'iron_golem', '钢铁高仑'],
    assassin: ['暗影的见证', 'ghoul', '食尸鬼'],
    dark_wizard: ['黑曜石祭坛', 'tashaba_lizardman_shaman', '塔沙巴蜥蜴人咒术士'],
    shillien_oracle: ['席琳的圣杯', 'marsh_stakato_worker', '沼泽司塔卡拓工人'],
    scavenger: ['寻宝者的眼光', 'marsh_stakato_soldier', '沼泽司塔卡拓士兵'],
    artisan: ['大师的砧台', 'iron_golem', '钢铁高仑'],
  } satisfies Record<string, [string, string, string]>;
  const gate = new Map<string, string>();
  for (const [slug, [title, mob, target]] of Object.entries(trials)) {
    const job = currentJobs.find((j) => j.id === id('job', slug));
    if (!job || job.tier > 1) throw new Error(`未找到试炼所属职业：${slug}`);
    const tier = job.tier + 1;
    const token = slug === 'dwarven_fighter' ? 'quest_mark_dwarf_craft' : `quest_mark_${job.archetype}_t${tier}`;
    const questId = localize(
      id('quest', `transfer_t${tier}_${slug}`),
      title,
      `接受${text[job.id]!.name}导师的考验：击败${target}三次，带回两枚${text[itemId(token)]!.name}。`,
    );
    quests.push({
      id: questId,
      category: 'class_transfer',
      repeatable: false,
      allowedJobIds: [job.id],
      minLevel: tier === 1 ? 19 : 39,
      prerequisiteQuestIds: [],
      objectives: [kill(mob, 3), collect(token, 2)],
      rewards: { gold: tier * 75, sp: tier * 12 },
    });
    gate.set(job.id, questId);
    drop(mob, token);
  }
  const jobs = currentJobs.map((job) => {
    if (job.tier !== 1 && job.tier !== 2) return job;
    const questId = gate.get(job.parentJobId!);
    if (!questId) throw new Error(`缺少父职试炼：${job.id}`);
    const other = job.unlockConditions.filter(
      (c) => !(c.type === 'QUEST_COMPLETED' && c.questId.startsWith('core:quest:transfer_t')),
    );
    return { ...job, unlockConditions: [...other, { type: 'QUEST_COMPLETED' as const, questId }] };
  });
  const milestones: [string, string, string, number, Objectives][] = [
    ['01_first_hunt', '说话之岛的晨猎', '替港口守卫驱赶三只尼比特狐狗。', 1, [kill('keltir', 3)]],
    [
      '02_life_skills',
      '矿山的第一炉火',
      '在矮人矿山开采铜矿三次，冶炼一块青铜锭。',
      1,
      [{ id: id('objective', 'mine_copper_ore'), legacyIndex: 0, type: 'GATHER_ACTION', actionId: id('action', 'mine_copper_ore'), qty: 3 }, craft('bronze_ingot', 1)],
    ],
    [
      '03_gludio_armaments',
      '古鲁丁的军备',
      '打造一把短剑并留作随身兵器；已装备的短剑也可向守备队出示。',
      10,
      [craft('short_sword', 0), collect('short_sword', 1, false)],
    ],
    ['04_gludio_boss', '夺回商路', '击败威胁商队的朗克蜥蜴人战士。', 16, [kill('langk_lizardman_warrior', 1)]],
    ['05_dion_vanguard', '狄恩的先遣队', '在狄恩丘陵击败三名豺狼巡逻兵。', 20, [kill('ol_mahum_patrol', 3)]],
    [
      '06_execution_purge',
      '处刑场的安魂曲',
      '击败食尸鬼五次，再让死亡追踪者安息。',
      30,
      [kill('ghoul', 5), kill('dead_seeker', 1, 1)],
    ],
    [
      '07_cruma_expedition',
      '高塔外的守门者',
      '穿过沼泽击败司塔卡拓女王，再前往塔外挑战破塔。',
      40,
      [kill('marsh_stakato_queen', 1), kill('porta', 1, 1)],
    ],
  ];
  let previous: string | undefined;
  for (const [slug, name, desc, minLevel, objectives] of milestones) {
    const key = localize(id('quest', `milestone_${slug}`), name, desc);
    quests.push({
      id: key,
      category: 'milestone',
      minLevel,
      prerequisiteQuestIds: previous ? [previous] : [],
      objectives,
      rewards: { gold: 15 + minLevel * 6, xp: 48 + minLevel * 40, sp: minLevel + 2 },
    });
    previous = key;
  }
  for (const [slug, mob, name, target, minLevel] of [
    ['starter_wilds', 'keltir', '海岸巡猎', '尼比特狐狗', 1],
    ['gludio_orcs', 'orc_fighter', '商道的悬赏', '兽人斗士', 10],
    ['ruins_undead', 'giant_poison_spider', '废墟除蛛', '巨大毒蜘蛛', 15],
    ['dion_mahum', 'ol_mahum_patrol', '丘陵警戒', '豺狼巡逻兵', 21],
    ['execution_ghouls', 'ghoul', '清剿食尸鬼', '食尸鬼', 28],
    ['cruma_stakato', 'marsh_stakato_soldier', '沼泽狩猎令', '沼泽司塔卡拓士兵', 33],
  ] as const) {
    quests.push({
      id: localize(id('quest', `bounty_${slug}`), name, `击败五只${target}后领取赏金。此委托可重复接取。`),
      category: 'bounty',
      repeatable: true,
      minLevel,
      objectives: [kill(mob, 5)],
      rewards: {
        gold: 10 + 3 * minLevel,
        sp: 1 + Math.ceil(minLevel / 5),
        xp: huntingXp(minLevel, 2),
      },
    });
  }
  drop('porta', 'quest_mimir_elixir_shard');
  quests.push({
    id: localize(
      id('quest', 'subclass_mimir_elixir'),
      '米密尔的灵药',
      '击败破塔三次，集齐三份灵药碎片，并亲手炼制勇武药剂供仪式使用。',
    ),
    category: 'subclass_unlock',
    minLevel: 75,
    objectives: [kill('porta', 3), collect('quest_mimir_elixir_shard', 3), craft('valor_elixir', 2)],
    rewards: { gold: 750, sp: 75 },
  });
  return { jobs, quests, trialDrops };
}
