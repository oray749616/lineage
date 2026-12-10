import { expect, it } from 'bun:test';
import { deserializeSave, GameEngine, serializeSave, xpForLevel } from '@lineage/engine';
import type { CharacterSnapshot, GameCommand } from '@lineage/engine';
import type { EquipmentSlot } from '@lineage/game-data';
import { ModifierPipeline } from '../src/modifiers/pipeline';
import { cert, item, job, m15, metadata, race, scenario, skill, status } from './fixtures/m15-pack';

const add = (starterJobId: string) => ({ type: 'ADD_SUBCLASS', starterJobId } as const);
const switchTo = (slotIndex: number) => ({ type: 'SWITCH_CLASS_SLOT', slotIndex } as const);
const learn = (skillId: string) => ({ type: 'LEARN_SKILL', skillId } as const);
const toggle = { type: 'TOGGLE_SKILL', skillId: skill.toggle, enabled: true } as const;
const claim = (subclassSlotIndex: number, tier: 65 | 70 | 75, certificationId: string) =>
  ({ type: 'CLAIM_CERTIFICATION', subclassSlotIndex, tier, certificationId } as const);

it('derives combat values from final primaries before adding equipment and sets', () => {
  const engine = scenario((state) => {
    state.bank = Object.fromEntries([item.sword, item.chest, item.legs, item.helm, item.shield, item.light, item.robe].map((id) => [id, 1]));
  });
  const names = engine.getUiSnapshot();
  const stats = () => engine.getUiSnapshot().derivedStats;
  expect(names.primaryStats).toEqual({ str: 35, dex: 34, con: 34, int: 32, wit: 24, men: 34 });
  expect(stats()).toMatchObject({ maxHp: 106, maxMp: 53, pAtk: 11, mAtk: 10.5, pDef: 2, mDef: 2.12,
    atkSpd: 312, accuracy: 36, evasion: 36, critDamage: 2, stunResist: 0, sleepResist: 0, silenceResist: 0, rootResist: 0, dotResist: 0 });
  expect(stats().hpRegen).toBeCloseTo(1.59);
  expect(stats().mpRegen).toBeCloseTo(0.954);
  expect(stats().castSpd).toBeCloseTo(366.3);
  expect(stats().pCritRate).toBeCloseTo(0.068);
  expect(stats().mCritRate).toBeCloseTo(0.058);
  const equip = (itemId: string, slot: EquipmentSlot) => expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId, slot }).ok).toBe(true);
  const unequip = (slot: EquipmentSlot) => expect(engine.dispatch({ type: 'UNEQUIP_SLOT', slot }).ok).toBe(true);
  equip(item.sword, 'weapon'); expect(stats().pAtk).toBe(13);
  equip(item.chest, 'chest'); expect(stats().maxMp).toBe(57);
  equip(item.legs, 'legs'); expect(stats().maxMp).toBe(53);
  unequip('legs');
  equip(item.helm, 'helmet'); expect(stats().maxHp).toBe(115);
  equip(item.shield, 'shield'); expect(stats()).toMatchObject({ pDef: 15, rootResist: 0.2 });
  unequip('helmet'); expect(stats()).toMatchObject({ pDef: 10, maxHp: 106 });
  equip(item.light, 'chest'); expect(stats().maxMp).toBe(61);
  equip(item.robe, 'chest'); expect(stats().maxMp).toBe(65);
  unequip('weapon'); expect(stats().pAtk).toBe(11);
});

it('rejects unsupported scopes even when the condition would not match', () => {
  expect(() => new ModifierPipeline().rebuild([{ stat: 'pAtk', op: 'flat', value: 1,
    scope: 'combat', condition: { type: 'SHIELD_EQUIPPED' } }])).toThrow('Unsupported modifier scope');
});

it('gates subclass creation, allows cross-race roots, and limits independent slots', () => {
  const low = scenario((s) => { s.classSlots[0]!.xp = xpForLevel(74); });
  expect(low.dispatch(add(job.alt))).toMatchObject({ code: 'LEVEL_REQUIRED' });
  const engine = scenario((s) => { s.classSlots[0]!.xp = xpForLevel(75); });
  expect(engine.dispatch(add(job.forbidden))).toMatchObject({ code: 'SUBCLASS_LOCKED' });
  expect(engine.dispatch(add(job.promoted))).toMatchObject({ code: 'SUBCLASS_LOCKED' });
  expect(engine.dispatch(add(job.main))).toMatchObject({ code: 'DUPLICATE_CLASS_LINE' });
  expect(engine.dispatch(add(job.alt)).events).toContainEqual({ type: 'SUBCLASS_ADDED', slotIndex: 1, jobId: job.alt });
  expect(engine.dispatch(add(job.alt))).toMatchObject({ code: 'DUPLICATE_CLASS_LINE' });
  expect(engine.exportState().classSlots[1]).toMatchObject({ xp: xpForLevel(40), sp: 0, jobHistory: [job.alt] });
  expect(engine.dispatch(add(job.third)).ok).toBe(true);
  expect(engine.dispatch(add(job.fourth)).ok).toBe(true);
  expect(engine.dispatch(add(job.fifth))).toMatchObject({ code: 'SUBCLASS_SLOT_LIMIT' });
  expect(engine.getUiSnapshot()).toMatchObject({ activeJobId: job.main, raceId: race.main });
});

it('switches slot toggles and clamps current HP and MP without refilling', () => {
  const engine = scenario((s) => { s.classSlots[0]!.xp = xpForLevel(75); s.combat.playerHp = 150; s.combat.playerMp = 100; });
  expect(engine.dispatch(add(job.alt)).ok).toBe(true);
  expect(engine.dispatch(toggle).ok).toBe(true);
  expect(engine.dispatch(switchTo(1)).events).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: status.focus });
  expect(engine.getUiSnapshot()).toMatchObject({ activeJobId: job.alt, combat: { playerHp: 76, playerMp: 38, playerStatuses: [] } });
  expect(engine.dispatch(toggle).ok).toBe(true);
  expect(engine.dispatch(switchTo(0)).events).toContainEqual(expect.objectContaining({ type: 'STATUS_APPLIED', statusId: status.focus }));
  expect(engine.getUiSnapshot().combat).toMatchObject({ playerHp: 76, playerMp: 38 });
  expect(engine.dispatch(switchTo(4))).toMatchObject({ code: 'INVALID_CLASS_SLOT' });
});

it('claims all certification tiers once, enforcing per-definition level caps globally', () => {
  const engine = scenario((s) => { s.classSlots[0]!.xp = xpForLevel(75); });
  engine.dispatch(add(job.alt)); engine.dispatch(add(job.third));
  expect(engine.dispatch(claim(1, 65, cert.first))).toMatchObject({ code: 'LEVEL_REQUIRED' });
  const state = engine.exportState();
  state.classSlots[1]!.xp = xpForLevel(75); state.classSlots[2]!.xp = xpForLevel(65);
  const ready = GameEngine.fromState(state, m15);
  const mainMax = ready.getUiSnapshot().combat.playerMaxHp;
  expect(ready.dispatch(claim(1, 65, cert.first)).ok).toBe(true);
  expect(ready.dispatch(claim(1, 65, cert.first))).toMatchObject({ code: 'CERTIFICATION_ALREADY_CLAIMED' });
  expect(ready.dispatch(claim(2, 65, cert.first))).toMatchObject({ code: 'CERTIFICATION_MAX_LEVEL' });
  expect(ready.dispatch(claim(1, 70, cert.second)).ok).toBe(true);
  expect(ready.dispatch(claim(1, 75, cert.third)).ok).toBe(true);
  expect(ready.getUiSnapshot().combat.playerMaxHp).toBe(mainMax + 30);
  expect(ready.dispatch(switchTo(1)).ok).toBe(true);
  expect(ready.getUiSnapshot().combat.playerMaxHp).toBe(106);
});

it('claims the same certification at 65 and 70, preserves both ranks on load and rejects invalid claims', () => {
  const created = scenario((state) => { state.classSlots[0]!.xp = xpForLevel(75); });
  expect(created.dispatch(add(job.alt)).ok).toBe(true);
  expect(created.dispatch(add(job.third)).ok).toBe(true);
  const state = created.exportState();
  state.classSlots[1]!.xp = xpForLevel(65);
  state.classSlots[2]!.xp = xpForLevel(75);
  const at65 = GameEngine.fromState(state, m15);
  const baseHp = at65.getUiSnapshot().derivedStats.maxHp;
  expect(at65.dispatch(claim(1, 65, cert.second)).ok).toBe(true);
  expect(at65.getUiSnapshot().derivedStats.maxHp).toBe(baseHp + 10);
  expect(at65.dispatch(claim(1, 70, cert.second))).toMatchObject({ code: 'LEVEL_REQUIRED' });
  const advanced = at65.exportState();
  advanced.classSlots[1]!.xp = xpForLevel(70);
  const at70 = GameEngine.fromState(advanced, m15);
  expect(at70.dispatch(claim(1, 70, cert.second)).ok).toBe(true);
  expect(at70.dispatch(claim(1, 70, cert.second))).toMatchObject({ code: 'CERTIFICATION_ALREADY_CLAIMED' });
  expect(at70.dispatch(claim(2, 65, cert.second))).toMatchObject({ code: 'CERTIFICATION_MAX_LEVEL' });
  expect(at70.dispatch(claim(2, 75, cert.second))).toMatchObject({ code: 'INVALID_CERTIFICATION' });

  const resumed = deserializeSave(serializeSave(at70, metadata), m15);
  expect(resumed.exportState()).toEqual(at70.exportState());
  expect(resumed.getUiSnapshot().derivedStats.maxHp).toBe(baseHp + 20);
  const invalid = resumed.exportState();
  invalid.classSlots[2]!.claimedCertifications[75] = cert.second;
  expect(() => GameEngine.fromState(invalid, m15)).toThrow('Invalid save reference classSlots.claimedCertifications');
  invalid.classSlots[2]!.claimedCertifications = { 65: cert.second };
  expect(() => GameEngine.fromState(invalid, m15)).toThrow('Invalid save reference certification maxLevel');
});

it('learns skills sequentially, charges SP and gold, and upgrades live modifiers', () => {
  const noSp = scenario();
  expect(noSp.dispatch(learn(skill.mastery))).toMatchObject({ code: 'INSUFFICIENT_SP' });
  const noGold = scenario((s) => { s.classSlots[0]!.sp = 20; });
  expect(noGold.dispatch(learn(skill.mastery))).toMatchObject({ code: 'INSUFFICIENT_GOLD' });
  const engine = scenario((s) => { s.classSlots[0]!.sp = 20; s.gold = 12; });
  expect(engine.dispatch(learn(skill.mastery)).events).toEqual([
    { type: 'SP_CHANGED', slotIndex: 0, amount: -4 }, { type: 'GOLD_CHANGED', amount: -3 },
    { type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.mastery, level: 1 },
  ]);
  expect(engine.getUiSnapshot().derivedStats.pAtk).toBe(15);
  expect(engine.dispatch(learn(skill.mastery))).toMatchObject({ code: 'LEVEL_REQUIRED' });
  expect(engine.dispatch(toggle).ok).toBe(true);
  expect(engine.dispatch(learn(skill.toggle)).events).toContainEqual(expect.objectContaining({ type: 'STATUS_APPLIED', statusId: status.focus2 }));
  expect(engine.getUiSnapshot().derivedStats.mAtk).toBe(18.5);
  const state = engine.exportState(); state.classSlots[0]!.xp = xpForLevel(2);
  const advanced = GameEngine.fromState(state, m15);
  expect(advanced.dispatch(learn(skill.mastery)).ok).toBe(true);
  expect(advanced.getUiSnapshot()).toMatchObject({ gold: 4, sp: 8 });
  expect(advanced.getUiSnapshot().derivedStats.pAtk).toBeCloseTo(21.1);
});

it('auto-unequips over-grade items on class switch and blocks switching on bank overflow', () => {
  const sSword = 'm15:item:s_sword';
  const extraItems = new Map(m15.items).set(sSword, {
    id: sSword, category: 'weapon', grade: 'S', weaponType: 'sword', equipSlot: 'weapon', sellPrice: 100,
    modifiers: [{ stat: 'pAtk', op: 'flat', value: 50 }],
  });
  const reg = { ...m15, items: extraItems };
  const state = new GameEngine(reg, { seed: 1 }).exportState();
  state.classSlots[0]!.xp = xpForLevel(76);
  state.bank[sSword] = 1;
  const engine = GameEngine.fromState(state, reg);
  expect(engine.dispatch(add(job.alt)).ok).toBe(true);
  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: sSword, slot: 'weapon' }).ok).toBe(true);
  expect(engine.dispatch(switchTo(1)).events).toContainEqual({ type: 'ITEM_ADDED', itemId: sSword, quantity: 1 });
  expect(engine.getInventorySnapshot()).toMatchObject({ equipment: {}, bank: { [sSword]: 1 } });

  const fullState = engine.exportState();
  fullState.activeClassSlotIndex = 0;
  fullState.equipment.weapon = sSword;
  fullState.bank[sSword] = Number.MAX_SAFE_INTEGER;
  const blocked = GameEngine.fromState(fullState, reg);
  const before = blocked.exportState();
  expect(blocked.dispatch(switchTo(1))).toEqual({ ok: false, code: 'CAPACITY_LIMIT', events: [] });
  expect(blocked.exportState()).toEqual(before);
});

it('does not auto-learn rank 2 over an unpurchased manual rank 1', () => {
  const mainJob = m15.jobs.get(job.main)!;
  const patchedJobs = new Map(m15.jobs).set(job.main, {
    ...mainJob,
    learnableSkills: mainJob.learnableSkills.map((row) =>
      row.skillId === skill.mastery && row.skillLevel === 2 ? { ...row, autoLearn: true } : row),
  });
  const reg = { ...m15, jobs: patchedJobs };
  const state = new GameEngine(reg, { seed: 1 }).exportState();
  state.classSlots[0]!.xp = xpForLevel(2);
  const engine = GameEngine.fromState(state, reg);
  // 触发升级或转职都不应跳过未付费的 1 级被动直接习得 2 级。
  expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: job.promoted }).ok).toBe(true);
  expect(engine.exportState().classSlots[0]!.learnedSkills[skill.mastery]).toBeUndefined();
});

it('auto-learns the next rank immediately after purchasing its prerequisite and refreshes passive stats and toggles', () => {
  const mainJob = m15.jobs.get(job.main)!;
  const jobs = new Map(m15.jobs).set(job.main, {
    ...mainJob,
    learnableSkills: mainJob.learnableSkills.map((row) =>
      row.skillLevel === 2 && (row.skillId === skill.mastery || row.skillId === skill.toggle)
        ? { ...row, requiredLevel: 2, autoLearn: true, spCost: 0, goldCost: 0 } : row),
  });
  const registry = { ...m15, jobs };
  const starter = new GameEngine(registry);
  expect(starter.dispatch(toggle).ok).toBe(true);
  const state = starter.exportState();
  Object.assign(state.classSlots[0]!, { xp: xpForLevel(2), sp: 4 });
  state.gold = 3;
  const engine = GameEngine.fromState(state, registry);
  const before = engine.getUiSnapshot().derivedStats;

  const result = engine.dispatch(learn(skill.mastery));
  expect(result.ok).toBe(true);
  expect(result.events.filter((event) => event.type === 'SKILL_LEARNED')).toEqual([
    { type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.mastery, level: 1 },
    { type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.mastery, level: 2 },
    { type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.toggle, level: 2 },
    { type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.bonus, level: 1 },
  ]);
  expect(result.events).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: status.focus });
  expect(engine.getUiSnapshot()).toMatchObject({
    gold: 0, sp: 0,
    combat: { playerStatuses: [expect.objectContaining({ statusId: status.focus2 })] },
    derivedStats: { pAtk: before.pAtk + 9, mAtk: before.mAtk + 4, maxHp: before.maxHp + 20 },
  });
});

it('restores a deeply frozen character snapshot with both class slots and combat preferences', () => {
  const starter = scenario((state) => { state.classSlots[0]!.xp = xpForLevel(75); });
  expect(starter.dispatch(add(job.alt)).ok).toBe(true);
  const state = starter.exportState();
  Object.assign(state.classSlots[1]!, { xp: xpForLevel(65), sp: 12 });
  const engine = GameEngine.fromState(state, m15);
  const commands: GameCommand[] = [
    toggle, switchTo(1), claim(1, 65, cert.first), toggle,
    { type: 'SET_SKILL_BAR', skillIds: [skill.strike] },
    { type: 'TOGGLE_SKILL', skillId: skill.strike, enabled: false },
    { type: 'SET_AUTO_HP_POTION', itemId: item.red, thresholdPct: 0.65 },
    { type: 'SET_AUTO_MP_POTION', itemId: item.blue, thresholdPct: 0.25 },
    { type: 'SET_AUTO_CLEANSE_POTION', itemId: item.clean },
    { type: 'SET_AUTO_SHOTS', soulshotItemId: item.soul, spiritshotItemId: item.spirit },
  ];
  for (const command of commands) expect(engine.dispatch(command).ok).toBe(true);

  const restored = deserializeSave(serializeSave(engine, metadata), m15);
  const snapshot: CharacterSnapshot = restored.getCharacterSnapshot();
  expect(snapshot).toEqual(engine.getCharacterSnapshot());
  expect(snapshot).toMatchObject({
    raceId: race.main, activeClassSlotIndex: 1,
    classSlots: [
      { jobId: job.main, level: 75, activeToggles: [skill.toggle] },
      { jobId: job.alt, jobHistory: [job.alt], xp: xpForLevel(65), level: 65, sp: 12,
        learnedSkills: { [skill.strike]: 1, [skill.toggle]: 1 }, skillBar: [skill.strike], disabledSkills: [skill.strike],
        activeToggles: [skill.toggle], claimedCertifications: { 65: cert.first } },
    ],
    combatPreferences: {
      autoHpPotionId: item.red, autoHpThresholdPct: 0.65, autoMpPotionId: item.blue, autoMpThresholdPct: 0.25,
      autoCleansePotionId: item.clean, autoSoulshotId: item.soul, autoSpiritshotId: item.spirit,
    },
  });
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(Object.isFrozen(snapshot.classSlots)).toBe(true);
  expect(Object.isFrozen(snapshot.combatPreferences)).toBe(true);
  for (const slot of snapshot.classSlots) {
    expect(Object.isFrozen(slot)).toBe(true);
    for (const value of [slot.jobHistory, slot.learnedSkills, slot.skillBar, slot.disabledSkills, slot.activeToggles, slot.claimedCertifications]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
  }
  expect(Reflect.set(snapshot.classSlots[1]!.learnedSkills, skill.strike, 99)).toBe(false);
  expect(Reflect.set(snapshot.combatPreferences, 'autoHpPotionId', null)).toBe(false);
  expect(restored.getCharacterSnapshot()).toEqual(snapshot);
  expect(restored.dispatch({ type: 'SET_SKILL_BAR', skillIds: [] }).ok).toBe(true);
  expect(snapshot.classSlots[1]!.skillBar).toEqual([skill.strike]);
  expect(restored.getCharacterSnapshot().classSlots[1]!.skillBar).toEqual([]);
});
