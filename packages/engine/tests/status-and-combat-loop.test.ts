import { expect, it } from 'bun:test';
import { deserializeSave, GameEngine, serializeSave, xpForLevel } from '@lineage/engine';
import type { ModifierEntry, StatusEffect } from '@lineage/game-data';
import type { ActiveStatusInstance, GameEngine as Engine, GameEvent } from '@lineage/engine';
import { applyStatus, computeStatusLandChance } from '../src/systems/status';
import { instance, item, job, m15, metadata, monster, race, scenario, skill, status } from './fixtures/m15-pack';

const start = (monsterId = monster.tank) => ({ type: 'START_COMBAT', monsterId } as const);
const use = (itemId: string) => ({ type: 'USE_CONSUMABLE', itemId } as const);
const bar = (...skillIds: string[]) => ({ type: 'SET_SKILL_BAR', skillIds } as const);
const toggle = (skillId: string, enabled: boolean) => ({ type: 'TOGGLE_SKILL', skillId, enabled } as const);
const attacks = (events: GameEvent[], attacker = 'player') => events.filter(
  (event): event is Extract<GameEvent, { type: 'COMBAT_ATTACK' }> => event.type === 'COMBAT_ATTACK' && event.attacker === attacker,
);
const only = (engine: Engine, skillId: string) => {
  expect(engine.dispatch(bar(skillId)).ok).toBe(true);
  if (skillId !== skill.strike) engine.dispatch(toggle(skill.strike, false));
};

it('persists natural regeneration remainders and restores more outside combat', () => {
  const idle = scenario((s) => { s.combat.playerHp = 40; s.combat.playerMp = 10; });
  const battle = scenario((s) => { s.combat.playerHp = 40; s.combat.playerMp = 10; s.combat.playerStatuses = [instance(status.stun)]; });
  battle.dispatch(start());
  const state = battle.exportState(); state.combat.encounter!.monsterStatuses = [instance(status.stun)];
  const active = GameEngine.fromState(state, m15);
  idle.step(2900); active.step(2900);
  const loaded = deserializeSave(serializeSave(active, metadata), m15);
  expect(loaded.exportState().combat).toMatchObject({ hpRegenAccumulatorMs: 2900, mpRegenAccumulatorMs: 2900 });
  idle.step(100); active.step(100); loaded.step(100);
  expect(loaded.exportState()).toEqual(active.exportState());
  expect(active.getUiSnapshot().combat).toMatchObject({ playerHp: 41, playerMp: 11 });
  expect(idle.getUiSnapshot().combat).toMatchObject({ playerHp: 47, playerMp: 14 });
});

it('uses compound consumables, persists cooldown and source IDs, and refuses unusable or overflowing use', () => {
  const engine = scenario((s) => {
    s.bank[item.tonic] = 2; s.combat.playerHp = 60; s.combat.playerMp = 5;
    s.combat.playerStatuses = [instance(status.root)];
  });
  const result = engine.dispatch(use(item.tonic));
  expect(result.ok).toBe(true);
  expect(result.events).toContainEqual({ type: 'STATUS_CLEANSED', target: 'player', statusId: status.root });
  expect(engine.getUiSnapshot().combat).toMatchObject({ playerHp: 65, playerMp: 15 });
  const loaded = deserializeSave(serializeSave(engine, metadata), m15);
  expect(loaded.exportState()).toEqual(engine.exportState());
  expect(loaded.dispatch(use(item.tonic))).toMatchObject({ code: 'CANNOT_USE_CONSUMABLE' });
  expect(loaded.step(200)).toContainEqual({ type: 'STATUS_TICK', target: 'player', statusId: status.hot, healHp: 2, restoreMp: 3 });
  loaded.step(700); expect(loaded.dispatch(use(item.tonic)).ok).toBe(true);
  const full = scenario((s) => { s.bank[item.blue] = 1; });
  expect(full.dispatch(use(item.blue))).toMatchObject({ code: 'CANNOT_USE_CONSUMABLE' });
  const capacity = scenario((s) => { s.bank[item.blue] = 1; s.combat.playerMp = 0; s.bankVersion = Number.MAX_SAFE_INTEGER; });
  const before = capacity.exportState();
  expect(capacity.dispatch(use(item.blue))).toMatchObject({ code: 'CAPACITY_LIMIT' });
  expect(capacity.exportState()).toEqual(before);
});

it('runs HP, MP and cleanse auto supplies independently before action', () => {
  const engine = scenario((s) => {
    s.bank = { [item.red]: 2, [item.blue]: 2, [item.clean]: 2 };
    s.combat.playerStatuses = [instance(status.silence)]; s.combat.playerHp = 40; s.combat.playerMp = 2;
  });
  expect(engine.dispatch({ type: 'SET_AUTO_MP_POTION', itemId: item.red, thresholdPct: 0.5 })).toMatchObject({ code: 'INVALID_CONSUMABLE' });
  expect(engine.dispatch({ type: 'SET_AUTO_MP_POTION', itemId: item.blue, thresholdPct: NaN })).toMatchObject({ code: 'INVALID_THRESHOLD' });
  engine.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: item.red, thresholdPct: 0.5 });
  engine.dispatch({ type: 'SET_AUTO_MP_POTION', itemId: item.blue, thresholdPct: 0.5 });
  engine.dispatch({ type: 'SET_AUTO_CLEANSE_POTION', itemId: item.clean });
  engine.dispatch(start());
  const events = engine.step(100);
  expect(events).toContainEqual({ type: 'STATUS_CLEANSED', target: 'player', statusId: status.silence });
  expect(engine.getUiSnapshot().combat).toMatchObject({ playerHp: 60, playerMp: 22 });
  engine.step(400);
  expect(engine.getInventorySnapshot().bank).toEqual({ [item.red]: 1, [item.blue]: 1, [item.clean]: 1 });
  engine.step(100);
  expect(engine.getInventorySnapshot().bank).toEqual({ [item.red]: 1, [item.clean]: 1 });
});

it('honors skill bar priority, costs, weapon and control gates, and falls back to a data-free basic attack', () => {
  const engine = scenario((s) => { s.equipment.weapon = item.sword; s.combat.playerHp = 50; s.combat.playerMp = 20; });
  expect(engine.dispatch(bar(skill.magic, skill.magic))).toMatchObject({ code: 'INVALID_SKILL_BAR' });
  engine.dispatch(bar(skill.magic, skill.physical_cast));
  engine.dispatch(start());
  expect(engine.getUiSnapshot().combat.playerActionIntervalMs).toBe(818);
  expect(attacks(engine.step(800))).toEqual([]);
  expect(attacks(engine.step(100))).toContainEqual(expect.objectContaining({ skillId: skill.magic, damageType: 'magic' }));
  expect(engine.getUiSnapshot().combat).toMatchObject({ playerHp: 48, playerMp: 10 });
  expect(attacks(engine.step(800))).toContainEqual(expect.objectContaining({ skillId: skill.physical_cast }));
  for (const gate of ['mp', 'hp', 'weapon', 'silence'] as const) {
    const fallback = scenario((s) => {
      if (gate !== 'weapon') s.equipment.weapon = item.sword;
      if (gate === 'mp') s.combat.playerMp = 0;
      if (gate === 'hp') s.combat.playerHp = 2;
      if (gate === 'silence') s.combat.playerStatuses = [instance(status.silence)];
    });
    only(fallback, skill.magic); fallback.dispatch(start());
    expect(attacks(fallback.step(2400))[0]?.skillId).toBe('');
  }
});

it('casts shield skills only with an equipped shield and falls back after removing or displacing it', () => {
  const engine = scenario((s) => { s.bank = { [item.shield]: 1, [item.greatsword]: 1 }; });
  expect(engine.dispatch({ type: 'LEARN_SKILL', skillId: skill.shield_strike }).ok).toBe(true);
  expect(engine.dispatch(bar(skill.shield_strike, skill.strike)).ok).toBe(true);
  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: item.shield, slot: 'shield' }).ok).toBe(true);
  expect(engine.dispatch(start()).ok).toBe(true);
  expect(attacks(engine.step(2400))[0]?.skillId).toBe(skill.shield_strike);

  expect(engine.dispatch({ type: 'UNEQUIP_SLOT', slot: 'shield' }).ok).toBe(true);
  expect(attacks(engine.step(2400))[0]?.skillId).toBe(skill.strike);

  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: item.shield, slot: 'shield' }).ok).toBe(true);
  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: item.greatsword, slot: 'weapon' }).ok).toBe(true);
  expect(engine.getInventorySnapshot().equipment).toEqual({ weapon: item.greatsword });
  expect(engine.dispatch(toggle(skill.strike, false)).ok).toBe(true);
  expect(attacks(engine.step(2400))[0]?.skillId).toBe('');
});

it('skips shield skills even if a monster definition bypasses pack validation', () => {
  const monsters = new Map(m15.monsters).set(monster.tank, {
    ...m15.monsters.get(monster.tank)!, skills: [{ skillId: skill.shield_strike, skillLevel: 1, weight: 1 }],
  });
  const engine = new GameEngine({ ...m15, monsters }, { seed: 1 });
  expect(engine.dispatch(start()).ok).toBe(true);
  expect(attacks(engine.step(2400), 'monster')).toEqual([]);
});

it('skips an unnecessary targeted cleanse, removes only poison when present and preserves generic cleanse', () => {
  const run = (skillId: string, debuffs: string[], elapsedMs: number) => {
    const engine = scenario((s) => { s.combat.playerStatuses = debuffs.map((id) => instance(id)); });
    if (skillId === skill.antidote) expect(engine.dispatch({ type: 'LEARN_SKILL', skillId }).ok).toBe(true);
    only(engine, skillId);
    expect(engine.dispatch(start()).ok).toBe(true);
    const events = engine.step(elapsedMs);
    return {
      events,
      cleansed: events.filter((event) => event.type === 'STATUS_CLEANSED'),
      remaining: engine.getUiSnapshot().combat.playerStatuses.map(({ statusId }) => statusId),
    };
  };
  const onlyBleed = run(skill.antidote, [status.bleed], 2400);
  expect(attacks(onlyBleed.events)[0]?.skillId).toBe('');
  expect(onlyBleed.cleansed).toEqual([]);
  expect(onlyBleed.remaining).toContain(status.bleed);
  const both = run(skill.antidote, [status.bleed, status.poison], 100);
  expect(both.cleansed).toEqual([{ type: 'STATUS_CLEANSED', target: 'player', statusId: status.poison }]);
  expect(both.remaining).toEqual([status.bleed]);
  const generic = run(skill.cleanse, [status.bleed], 2400);
  expect(generic.cleansed).toEqual([{ type: 'STATUS_CLEANSED', target: 'player', statusId: status.bleed }]);
  expect(generic.remaining).not.toContain(status.bleed);
});

it('heals using the max HP and healing modifier applied earlier by the same skill, capped at missing HP', () => {
  for (const [hp, amount] of [[40, 55], [106, 40]] as const) {
    const engine = scenario((s) => { s.combat.playerHp = hp; });
    expect(engine.dispatch({ type: 'LEARN_SKILL', skillId: skill.rally }).ok).toBe(true);
    only(engine, skill.rally);
    expect(engine.dispatch(start()).ok).toBe(true);
    expect(engine.step(100)).toEqual([
      { type: 'COMBAT_ACTION', actor: 'player', skillId: skill.rally },
      { type: 'STATUS_APPLIED', target: 'player', statusId: status.rally, durationMs: 10_000, stacks: 1 },
      { type: 'COMBAT_HEAL', target: 'player', source: 'skill', skillId: skill.rally, amount },
    ]);
    expect(engine.getUiSnapshot().combat).toMatchObject({ playerMaxHp: 146, playerHp: hp + amount });
  }
});

it('steals life on landed unarmed and melee basic attacks, applying heal modifiers and the HP cap', () => {
  for (const [weapon, hp] of [[undefined, 40], [item.sword, 40], [item.greatsword, 105]] as const) {
    const engine = scenario((s) => {
      if (weapon) s.equipment.weapon = weapon;
      s.combat.playerHp = hp;
      s.combat.playerStatuses = [instance(status.vampiric)];
    });
    only(engine, skill.strike);
    expect(engine.dispatch(toggle(skill.strike, false)).ok).toBe(true);
    expect(engine.dispatch(start()).ok).toBe(true);
    expect(engine.getUiSnapshot().derivedStats.lifeStealPct).toBe(0.5);
    const events = engine.step(2400);
    const hit = attacks(events)[0]!;
    expect(hit).toMatchObject({ skillId: '', isMiss: false, damageType: 'physical' });
    const amount = Math.min(106 - hp, Math.round(hit.damage * 0.5 * 1.5));
    expect(amount).toBeGreaterThan(0);
    expect(events[events.indexOf(hit) + 1]).toEqual({ type: 'COMBAT_HEAL', target: 'player', source: 'lifesteal', amount });
    expect(engine.getUiSnapshot().combat.playerHp).toBe(hp + amount - attacks(events, 'monster')[0]!.damage);
  }
});

it('never steals life on a miss, bow basic attack, active physical skill or magic skill', () => {
  const cases = [
    { seed: 2, chosen: '', weapon: undefined, damageType: 'physical', isMiss: true },
    { seed: 1, chosen: '', weapon: item.bow, damageType: 'physical', isMiss: false },
    { seed: 1, chosen: skill.strike, weapon: item.sword, damageType: 'physical', isMiss: false },
    { seed: 1, chosen: skill.magic, weapon: item.sword, damageType: 'magic', isMiss: false },
  ];
  for (const { seed, chosen, weapon, damageType, isMiss } of cases) {
    const engine = scenario((s) => {
      if (weapon) s.equipment.weapon = weapon;
      s.combat.playerHp = 40;
      s.combat.playerStatuses = [instance(status.vampiric)];
    }, seed);
    only(engine, chosen || skill.strike);
    if (!chosen) expect(engine.dispatch(toggle(skill.strike, false)).ok).toBe(true);
    expect(engine.dispatch(start()).ok).toBe(true);
    const events = engine.step(2400);
    expect(attacks(events)[0]).toMatchObject({ skillId: chosen, damageType, isMiss });
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'COMBAT_HEAL', source: 'lifesteal' }));
  }
});

it('matches shot grade, uses each kind for its attack, scales cast time, and handles the last charge', () => {
  const engine = scenario((s) => { s.equipment.weapon = item.sword; s.bank = { [item.soul]: 2, [item.spirit]: 2, [item.wrong]: 2 }; });
  only(engine, skill.magic);
  expect(engine.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: item.spirit, spiritshotItemId: item.soul })).toMatchObject({ code: 'INVALID_SHOT' });
  engine.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: item.wrong, spiritshotItemId: item.spirit });
  engine.dispatch(start());
  expect(engine.getUiSnapshot().combat.playerActionIntervalMs).toBe(545);
  const uncharged = scenario((s) => { s.equipment.weapon = item.sword; });
  only(uncharged, skill.magic); uncharged.dispatch(start());
  const plainMagic = attacks(uncharged.step(900))[0]!;
  const chargedMagic = attacks(engine.step(600))[0]!;
  expect(chargedMagic).toMatchObject({ skillId: skill.magic, shotUsed: item.spirit });
  expect(Math.abs(chargedMagic.damage - 2 * plainMagic.damage)).toBeLessThanOrEqual(1);
  expect(engine.getInventorySnapshot().bank[item.spirit]).toBeUndefined();
  expect(attacks(engine.step(2300)).every((attack) => attack.shotUsed === null)).toBe(true);
  expect(engine.getInventorySnapshot().bank[item.wrong]).toBe(2);
  const physical = scenario((s) => { s.equipment.weapon = item.sword; s.bank = { [item.soul]: 2, [item.spirit]: 2 }; });
  only(physical, skill.physical_cast);
  physical.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: item.soul, spiritshotItemId: item.spirit });
  physical.dispatch(start());
  expect(physical.getUiSnapshot().combat.playerActionIntervalMs).toBe(818);
  const plainPhysical = scenario((s) => { s.equipment.weapon = item.sword; });
  only(plainPhysical, skill.physical_cast); plainPhysical.dispatch(start());
  const plainHit = attacks(plainPhysical.step(4000)).find((attack) => !attack.isMiss)!;
  const physicalAttacks = attacks(physical.step(4000)).filter((attack) => !attack.isMiss);
  expect(physicalAttacks[0]?.shotUsed).toBe(item.soul);
  expect(Math.abs(physicalAttacks[0]!.damage - 2 * plainHit.damage)).toBeLessThanOrEqual(1);
  expect(physicalAttacks.slice(1).every((attack) => attack.shotUsed === null)).toBe(true);
  expect(physical.getInventorySnapshot().bank[item.spirit]).toBe(2);
});

it('renews buffs only near expiration and turns off a draining toggle when MP is exhausted', () => {
  const engine = scenario((s) => { s.combat.playerMp = 6; });
  engine.dispatch(bar(skill.might, skill.strike));
  expect(engine.dispatch(toggle(skill.toggle, true)).ok).toBe(true);
  engine.dispatch(start());
  const first = engine.step(3000);
  expect(first.filter((event) => event.type === 'STATUS_APPLIED' && event.statusId === status.might)).toHaveLength(1);
  expect(engine.getUiSnapshot().derivedStats.pAtk).toBe(17);
  expect(first).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: status.focus });
  expect(engine.exportState().classSlots[0]!.activeToggles).toEqual([]);
  const renewable = scenario(); renewable.dispatch(bar(skill.might, skill.strike)); renewable.dispatch(start());
  const renewals = renewable.step(12_000).filter((event) => event.type === 'STATUS_APPLIED' && event.statusId === status.might);
  expect(renewals).toHaveLength(2);
  renewable.dispatch(toggle(skill.toggle, true));
  expect(renewable.dispatch(toggle(skill.toggle, false)).events).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: status.focus });
});

it('executes cleanse and MP restoration skills instead of wasting casts on full or clean targets', () => {
  const engine = scenario((s) => { s.combat.playerMp = 4; s.combat.playerStatuses = [instance(status.root)]; });
  engine.dispatch(bar(skill.cleanse, skill.restore, skill.strike)); engine.dispatch(start());
  const events = engine.step(4800);
  expect(events).toContainEqual({ type: 'STATUS_CLEANSED', target: 'player', statusId: status.root });
  expect(events).toContainEqual({ type: 'COMBAT_MP_RESTORED', target: 'player', source: 'skill', skillId: skill.restore, amount: 11 });
});

it('supports status stacking, higher-order replacement, and deterministic CON/MEN resistance bounds', () => {
  const list: ActiveStatusInstance[] = [];
  for (let i = 0; i < 3; i++) expect(applyStatus(list, 'player', status.weak, 100, skill.might, m15, () => {})).toBe(true);
  expect(list[0]!.stacks).toBe(2);
  expect(applyStatus(list, 'player', status.strong, 300, skill.might, m15, () => {})).toBe(true);
  expect(applyStatus(list, 'player', status.weak, 100, skill.might, m15, () => {})).toBe(false);
  expect(list).toEqual([instance(status.strong, skill.might, 300)]);
  const buffed = scenario((s) => { s.combat.playerStatuses = list; s.combat.playerHp = 130; });
  expect(buffed.getUiSnapshot()).toMatchObject({ primaryStats: { con: 43 }, combat: { playerMaxHp: 120, playerHp: 120 } });
  buffed.step(300);
  expect(buffed.getUiSnapshot().combat).toMatchObject({ playerMaxHp: 106, playerHp: 106 });
  const primary = scenario().getUiSnapshot().primaryStats;
  const stun = m15.statuses.get(status.stun)!;
  const burn = m15.statuses.get(status.burn)!;
  const resists = { stunResist: 0.9, sleepResist: 0, silenceResist: 0, rootResist: 0, dotResist: -0.9 };
  expect(computeStatusLandChance(0, stun, primary, resists)).toBe(0);
  expect(computeStatusLandChance(0.5, stun, { ...primary, con: 99 }, resists)).toBe(0.1);
  expect(computeStatusLandChance(0.9, burn, { ...primary, men: 1 }, resists)).toBe(0.9);
  expect(computeStatusLandChance(0.5, burn, { ...primary, men: 40 }, { ...resists, dotResist: 0 })).toBeCloseTo(0.45);
});

it('stuns stop action, sleep breaks on damage, and root blocks changing target without blocking attacks or stop', () => {
  const sleeping = scenario((s) => { s.combat.playerStatuses = [instance(status.sleep)]; }, 1);
  sleeping.dispatch(start(monster.fatal));
  // 攻击必中的魔法仍受击惊醒；额外血量避免把惊醒误测成阵亡清除。
  const state = sleeping.exportState(); state.combat.playerHp = 200_000;
  const high = { ...m15, races: new Map(m15.races).set(race.main, { ...m15.races.get(race.main)!, racialModifiers: [{ stat: 'maxHp', op: 'flat', value: 200_000 }] }) };
  const woken = GameEngine.fromState(state, high);
  const events = woken.step(2400);
  expect(attacks(events)).toEqual([]);
  expect(events).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: status.sleep });
  expect(woken.getUiSnapshot().activeActivity).not.toBeNull();
  const stunned = scenario((s) => { s.combat.playerStatuses = [instance(status.stun, skill.enemy, 2500)]; });
  stunned.dispatch(start()); expect(attacks(stunned.step(2400))).toEqual([]);
  const rooted = scenario((s) => { s.combat.playerStatuses = [instance(status.root)]; });
  only(rooted, skill.strike); rooted.dispatch(start());
  expect(rooted.dispatch(start(monster.mob))).toMatchObject({ code: 'ROOTED' });
  expect(attacks(rooted.step(2400))).not.toHaveLength(0);
  expect(rooted.dispatch({ type: 'STOP_ACTION' }).ok).toBe(true);
});

it('applies MP cost modifiers and separate crit rates; accuracy and shield influence physical attacks', () => {
  const stats: ModifierEntry[] = [
    { stat: 'mpCostPct', op: 'addPct', value: -0.5 }, { stat: 'mCritRate', op: 'flat', value: 1 }, { stat: 'pCritRate', op: 'flat', value: 1 },
    { stat: 'critDamage', op: 'flat', value: 1 }, { stat: 'accuracy', op: 'flat', value: 300 },
  ];
  const base = m15.races.get(race.main)!;
  const extra = { ...m15, races: new Map(m15.races).set(race.main, { ...base, racialModifiers: [...base.racialModifiers, ...stats] }) };
  const state = scenario((s) => { s.combat.playerMp = 5; s.equipment.weapon = item.sword; }).exportState();
  const mage = GameEngine.fromState(state, extra);
  only(mage, skill.magic); mage.dispatch(start());
  expect(attacks(mage.step(900))[0]).toMatchObject({ isCrit: true, damageType: 'magic', damage: expect.any(Number) });
  expect(mage.getUiSnapshot().combat.playerMp).toBe(0);
  const fighter = GameEngine.fromState(state, extra);
  only(fighter, skill.strike); fighter.dispatch(start());
  expect(attacks(fighter.step(2400))[0]).toMatchObject({ isCrit: true, isMiss: false });
  expect(attacks(fighter.step(2400)).some((attack) => attack.isCrit)).toBe(true);
  const evasive = { ...m15, monsters: new Map(m15.monsters).set(monster.tank, { ...m15.monsters.get(monster.tank)!, stats: { ...m15.monsters.get(monster.tank)!.stats, evasion: 1000 } }) };
  const misses = GameEngine.fromState(state, evasive);
  only(misses, skill.strike); misses.dispatch(start());
  expect(attacks(misses.step(9200)).some((attack) => attack.isMiss && attack.damage === 0)).toBe(true);
  const damageTaken = (enemy: string, shield: boolean) => {
    const engine = scenario((s) => { if (shield) s.equipment.shield = item.shield; });
    only(engine, skill.strike); engine.dispatch(start(enemy));
    return attacks(engine.step(2400), 'monster')[0]!.damage;
  };
  expect(damageTaken(monster.tank, true)).toBeLessThan(damageTaken(monster.tank, false));
  expect(damageTaken(monster.pierce, true)).toBe(damageTaken(monster.pierce, false));
});

it('settles periodic damage on both targets and deducts death XP without de-leveling', () => {
  const floor = xpForLevel(2);
  const penalty = 12; // Lv2 原本扣 3 点经验。
  for (const progress of [1, penalty + 2]) {
    const dying = scenario((s) => {
      s.classSlots[0]!.xp = floor + progress; s.combat.playerHp = 6;
      s.combat.playerStatuses = [instance(status.burn), instance(status.permanent)];
    });
    dying.dispatch(toggle(skill.toggle, true)); dying.dispatch(start());
    const events = dying.step(100);
    expect(events).toContainEqual({ type: 'STATUS_TICK', target: 'player', statusId: status.burn, damage: 6 });
    expect(events).toContainEqual({ type: 'CLASS_XP_LOST', slotIndex: 0, jobId: job.main, amount: Math.min(progress, penalty) });
    expect(events).toContainEqual({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
    const snapshot = dying.getUiSnapshot();
    expect(snapshot).toMatchObject({ characterLevel: 2, classXp: floor + Math.max(0, progress - penalty), activeActivity: null });
    expect(snapshot.combat.playerStatuses.map(({ statusId }) => statusId)).toEqual([status.permanent]);
    expect(snapshot.combat.playerHp).toBe(snapshot.combat.playerMaxHp);
    expect(snapshot.combat.playerMp).toBe(snapshot.combat.playerMaxMp);
    expect(dying.exportState().classSlots[0]!.activeToggles).toEqual([]);
  }
  const dot = scenario(); only(dot, skill.venom); dot.dispatch(start(monster.mob));
  expect(dot.step(1200)).toContainEqual({ type: 'MONSTER_DEFEATED', monsterId: monster.mob });
  const idle = scenario((s) => { s.combat.playerHp = 5; s.combat.playerStatuses = [instance(status.burn)]; });
  idle.step(100);
  expect(idle.getUiSnapshot().combat.playerHp).toBe(1);
});

it('stops zero-cooldown buff potions from draining inventory when HP or MP cannot improve', () => {
  const zeroCdPotion = 'm15:item:zero_cd_tonic';
  const reg = {
    ...m15,
    items: new Map(m15.items).set(zeroCdPotion, {
      id: zeroCdPotion, category: 'consumable', sellPrice: 1,
      consumableEffect: { healHp: 20, restoreMp: 20, applyStatusId: status.hot, statusDurationMs: 1000, cooldownMs: 0 },
    }),
  };
  const state = new GameEngine(reg, { seed: 1 }).exportState();
  state.bank[zeroCdPotion] = 50;
  const engine = GameEngine.fromState(state, reg);
  expect(engine.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: zeroCdPotion, thresholdPct: 1 }).ok).toBe(true);
  expect(engine.dispatch({ type: 'SET_AUTO_MP_POTION', itemId: zeroCdPotion, thresholdPct: 1 }).ok).toBe(true);
  engine.dispatch(start());
  engine.step(100);
  // 满血满蓝状态下不应因附带可刷新状态而刷空 50 瓶药水。
  expect(engine.getInventorySnapshot().bank[zeroCdPotion]).toBe(50);
});

it('normalizes status tick accumulators when a balance update shortens tickIntervalMs', () => {
  const engine = scenario((s) => {
    s.combat.playerStatuses = [{ statusId: status.focus, sourceSkillId: skill.toggle, remainingMs: 100, stacks: 1, tickAccumulatorMs: 800 }];
    s.classSlots[0]!.activeToggles = [skill.toggle];
  });
  const saved = serializeSave(engine, metadata);
  const shorterStatuses = new Map(m15.statuses).set(status.focus, { ...m15.statuses.get(status.focus)!, tickIntervalMs: 500 });
  const reloaded = deserializeSave(saved, { ...m15, statuses: shorterStatuses });
  expect(reloaded.exportState().combat.playerStatuses[0]!.tickAccumulatorMs).toBe(300);
});

it('clamps old player and monster status stacks before recalculating stats and resources', () => {
  const oldDefinition: StatusEffect = { ...m15.statuses.get(status.weak)!, modifiers: [{ stat: 'maxHp', op: 'flat', value: 20 }] };
  const oldRegistry = { ...m15, statuses: new Map(m15.statuses).set(status.weak, oldDefinition) };
  const engine = new GameEngine(oldRegistry);
  expect(engine.dispatch(start()).ok).toBe(true);
  const state = engine.exportState();
  state.combat.playerStatuses = [{ ...instance(status.weak), stacks: 2 }];
  state.combat.encounter!.monsterStatuses = [{ ...instance(status.weak), stacks: 2 }];
  state.combat.playerHp += 40;
  state.combat.encounter!.monsterHp += 40;
  const oldEngine = GameEngine.fromState(state, oldRegistry);
  const before = oldEngine.getUiSnapshot().combat;
  expect(before.playerHp).toBe(before.playerMaxHp);
  expect(before.monsterHp).toBe(before.monsterMaxHp);

  const statuses = new Map(oldRegistry.statuses).set(status.weak, { ...oldDefinition, maxStacks: 1 });
  const restored = deserializeSave(serializeSave(oldEngine, metadata), { ...oldRegistry, statuses });
  expect(restored.getUiSnapshot().combat).toMatchObject({
    playerStatuses: [expect.objectContaining({ statusId: status.weak, stacks: 1 })],
    monsterStatuses: [expect.objectContaining({ statusId: status.weak, stacks: 1 })],
    playerMaxHp: before.playerMaxHp - 20, playerHp: before.playerHp - 20,
    monsterMaxHp: before.monsterMaxHp - 20, monsterHp: before.monsterHp - 20,
  });
});

it('does not starve longer monster skills, allows silenced MP physical skills, and consumes soulshots on miss', () => {
  const fastSkill = 'm15:cskill:fast_hit';
  const slowSkill = 'm15:cskill:slow_hit';
  const mpPhysical = 'm15:cskill:mp_strike';
  const skills = new Map(m15.combatSkills)
    .set(fastSkill, { id: fastSkill, kind: 'active', requiresShield: false, levels: [{ level: 1, mpCost: 0, hpCost: 0, castTimeMs: 900, cooldownMs: 0, effects: [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk', power: 1, ratio: 1, canCrit: false, ignoreShield: false }] }] })
    .set(slowSkill, { id: slowSkill, kind: 'active', requiresShield: false, levels: [{ level: 1, mpCost: 0, hpCost: 0, castTimeMs: 2400, cooldownMs: 0, effects: [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk', power: 1, ratio: 1, canCrit: false, ignoreShield: false }] }] })
    .set(mpPhysical, { id: mpPhysical, kind: 'active', requiresShield: false, levels: [{ level: 1, mpCost: 5, hpCost: 0, castTimeMs: 0, cooldownMs: 0, effects: [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk', power: 2, ratio: 1, canCrit: false, ignoreShield: false }] }] });
  const duoMonster = {
    ...m15.monsters.get(monster.tank)!,
    stats: { ...m15.monsters.get(monster.tank)!.stats, pAtk: 1, evasion: 1000 },
    skills: [{ skillId: fastSkill, skillLevel: 1, weight: 1 }, { skillId: slowSkill, skillLevel: 1, weight: 1 }] as [
      { skillId: string; skillLevel: number; weight: number },
      { skillId: string; skillLevel: number; weight: number },
    ],
  };
  const mainJob = m15.jobs.get(job.main)!;
  const reg = {
    ...m15,
    combatSkills: skills,
    monsters: new Map(m15.monsters).set(monster.tank, duoMonster),
    jobs: new Map(m15.jobs).set(job.main, {
      ...mainJob,
      learnableSkills: [...mainJob.learnableSkills, { skillId: mpPhysical, skillLevel: 1, requiredLevel: 1, spCost: 0, goldCost: 0, autoLearn: true }],
    }),
  };
  const state = new GameEngine(reg, { seed: 7 }).exportState();
  state.equipment.weapon = item.sword;
  state.bank[item.soul] = 20;
  state.combat.playerStatuses = [instance(status.silence, skill.enemy, 30_000)];
  const engine = GameEngine.fromState(state, reg);
  engine.dispatch(bar(mpPhysical));
  engine.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: item.soul, spiritshotItemId: null });
  engine.dispatch(start(monster.tank));
  const events = engine.step(24_000);
  const monsterSkills = new Set(attacks(events, 'monster').map((attack) => attack.skillId));
  expect(monsterSkills).toEqual(new Set([fastSkill, slowSkill]));
  const playerHits = attacks(events, 'player');
  expect(playerHits.some((attack) => attack.skillId === mpPhysical)).toBe(true);
  expect(playerHits.some((attack) => attack.isMiss && attack.shotUsed === item.soul)).toBe(true);
});

it('evaluates ignoreShield through ModifierPipeline, mitigates DoTs by dotDamageType, and expires lethal persistOnDeath DoTs', () => {
  // 含未满足武器条件的盾牌 pDef 不得在 ignoreShield 时被误减。
  const condShield = {
    ...m15.items.get(item.shield)!,
    modifiers: [{ stat: 'pDef' as const, op: 'flat' as const, value: 40, condition: { type: 'WEAPON_TYPE' as const, weaponTypes: ['dagger'] as ['dagger'] } }],
  };
  const reg = { ...m15, items: new Map(m15.items).set(item.shield, condShield) };
  const taken = (equipShield: boolean) => {
    const state = new GameEngine(reg, { seed: 1 }).exportState();
    if (equipShield) state.equipment.shield = item.shield;
    const engine = GameEngine.fromState(state, reg);
    engine.dispatch(start(monster.pierce));
    return attacks(engine.step(2400), 'monster')[0]!.damage;
  };
  expect(taken(true)).toBe(taken(false));

  // physical DoT 走 pDef 减免，magic DoT 走 mDef 减免。
  const physBleed = 'm15:status:bleed';
  const persistDot = 'm15:status:persist_dot';
  const dotReg = {
    ...m15,
    statuses: new Map(m15.statuses)
      .set(physBleed, { id: physBleed, category: 'debuff', stackGroup: physBleed, stackOrder: 1, maxStacks: 1, resistStat: 'con', cleanseable: true, persistOnDeath: false, breakOnDamage: false, tickIntervalMs: 100, dotDamagePerTick: 20, dotDamageType: 'physical', modifiers: [] })
      .set(persistDot, { id: persistDot, category: 'debuff', stackGroup: persistDot, stackOrder: 1, maxStacks: 1, resistStat: 'men', cleanseable: true, persistOnDeath: true, breakOnDamage: false, tickIntervalMs: 100, dotDamagePerTick: 20, dotDamageType: 'magic', modifiers: [] }),
    races: new Map(m15.races).set(race.main, {
      ...m15.races.get(race.main)!,
      racialModifiers: [{ stat: 'pDef', op: 'flat', value: 100 }, { stat: 'mDef', op: 'flat', value: 0 }],
    }),
  };
  const dotState = new GameEngine(dotReg, { seed: 1 }).exportState();
  dotState.combat.playerStatuses = [instance(physBleed, skill.enemy, 200), instance(status.burn, skill.enemy, 200)];
  const dotEngine = GameEngine.fromState(dotState, dotReg);
  const dotTicks = dotEngine.step(100).filter((e) => e.type === 'STATUS_TICK');
  expect(dotTicks).toContainEqual({ type: 'STATUS_TICK', target: 'player', statusId: physBleed, damage: 10 });
  expect(dotTicks).toContainEqual({ type: 'STATUS_TICK', target: 'player', statusId: status.burn, damage: 6 });

  // persistOnDeath DoT 在最后 100ms 跳死玩家时，应随该 Tick 过期，不再残留。
  const lethalState = new GameEngine(dotReg, { seed: 1 }).exportState();
  lethalState.combat.playerHp = 5;
  lethalState.combat.playerStatuses = [instance(persistDot, skill.enemy, 100)];
  const lethalEngine = GameEngine.fromState(lethalState, dotReg);
  lethalEngine.dispatch(start());
  const lethalEvents = lethalEngine.step(100);
  expect(lethalEvents).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: persistDot });
  expect(lethalEvents).toContainEqual({ type: 'PLAYER_DEFEATED', monsterId: monster.tank });
  expect(lethalEngine.getUiSnapshot().combat.playerStatuses).toEqual([]);
});
