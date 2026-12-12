import { expect, it } from 'bun:test';
import { deserializeSave, GameEngine, serializeSave, xpForLevel } from '@lineage/engine';
import { QuestSchema } from '@lineage/game-data';
import { activity, item, job, m15, metadata, monster, quest, scenario, skill } from './fixtures/m15-pack';

const buy = (itemId = item.ore, quantity = 1, shopId = activity.shop) => ({ type: 'BUY_ITEM', shopId, itemId, quantity } as const);
const accept = (questId: string) => ({ type: 'ACCEPT_QUEST', questId } as const);
const turnIn = (questId: string) => ({ type: 'TURN_IN_QUEST', questId } as const);
const craft = { type: 'START_CRAFTING', recipeId: activity.craft } as const;
const gather = { type: 'START_GATHERING', actionId: activity.gather } as const;

it('sells whole bundles and preflights the price and inventory as one transaction', () => {
  const engine = scenario((s) => { s.gold = 10; });
  expect(engine.dispatch(buy(item.ore, 1, 'm15:shop:unknown'))).toMatchObject({ code: 'UNKNOWN_SHOP' });
  expect(engine.dispatch(buy(item.red))).toMatchObject({ code: 'ITEM_NOT_FOR_SALE' });
  expect(engine.dispatch(buy(item.bar))).toMatchObject({ code: 'ITEM_LOCKED' });
  expect(engine.dispatch(buy(item.ore, 1.5))).toMatchObject({ code: 'INVALID_QUANTITY' });
  expect(engine.dispatch(buy(item.ore, Number.MAX_SAFE_INTEGER))).toMatchObject({ code: 'CAPACITY_LIMIT' });
  expect(engine.dispatch(buy(item.ore, 4))).toMatchObject({ code: 'INSUFFICIENT_GOLD' });
  expect(engine.dispatch(buy(item.ore, 3)).events).toEqual([
    { type: 'GOLD_CHANGED', amount: -9 }, { type: 'ITEM_ADDED', itemId: item.ore, quantity: 6 },
  ]);
  expect(engine.getUiSnapshot().gold).toBe(1);
  const full = scenario((s) => { s.gold = 10; s.bank[item.ore] = Number.MAX_SAFE_INTEGER - 1; });
  const before = full.exportState();
  expect(full.dispatch(buy())).toMatchObject({ code: 'CAPACITY_LIMIT' });
  expect(full.exportState()).toEqual(before);
});

it('deducts crafting fees only for finished batches and stops on exhausted gold or capacity', () => {
  const noGold = scenario((s) => { s.bank[item.ore] = 1; });
  expect(noGold.dispatch(craft)).toMatchObject({ code: 'INSUFFICIENT_GOLD' });
  const engine = scenario((s) => { s.gold = 5; s.bank[item.ore] = 4; });
  expect(engine.dispatch(craft).ok).toBe(true);
  expect(engine.step(300)).toEqual([]);
  expect(engine.step(1000)).toContainEqual({ type: 'ACTION_STOPPED', reason: 'OUT_OF_MATERIALS' });
  expect(engine.getInventorySnapshot().bank).toEqual({ [item.ore]: 3, [item.bar]: 2 });
  expect(engine.getUiSnapshot().gold).toBe(2);
  const full = scenario((s) => { s.gold = 6; s.bank = { [item.ore]: 2, [item.bar]: Number.MAX_SAFE_INTEGER - 2 }; });
  expect(full.dispatch(craft).ok).toBe(true);
  expect(full.step(900)).toContainEqual({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
  expect(full.getUiSnapshot().gold).toBe(3);
  expect(full.getInventorySnapshot().bank[item.ore]).toBe(1);
});

it('tracks gather, manufacture, collection and kill progress, consumes only turn-in items, and auto-learns across levels', () => {
  const engine = scenario((s) => { s.gold = 3; s.equipment.weapon = item.sword; });
  expect(engine.dispatch(accept(quest.locked))).toMatchObject({ code: 'LEVEL_REQUIRED' });
  expect(engine.dispatch(accept(quest.race))).toMatchObject({ code: 'QUEST_LOCKED' });
  expect(engine.dispatch(accept(quest.job))).toMatchObject({ code: 'QUEST_LOCKED' });
  expect(engine.dispatch(accept(quest.work)).ok).toBe(true);
  expect(engine.dispatch(accept(quest.work))).toMatchObject({ code: 'QUEST_ALREADY_ACTIVE' });
  expect(engine.getQuestSnapshot().active[quest.work]?.progress).toEqual([0, 0, 0, 1]);
  expect(engine.dispatch(turnIn(quest.work))).toMatchObject({ code: 'QUEST_INCOMPLETE' });
  engine.dispatch(gather); engine.step(400);
  engine.dispatch(craft); engine.fastForward(400);
  expect(engine.getQuestSnapshot().active[quest.work]?.progress).toEqual([1, 2, 2, 1]);
  const result = engine.dispatch(turnIn(quest.work));
  expect(result.ok).toBe(true);
  expect(result.events).toContainEqual({ type: 'CLASS_LEVEL_UP', slotIndex: 0, jobId: job.main, level: 2 });
  expect(result.events).toContainEqual({ type: 'SKILL_LEARNED', slotIndex: 0, skillId: skill.bonus, level: 1 });
  expect(engine.getUiSnapshot()).toMatchObject({ gold: 4, sp: 9, combat: { playerMaxHp: 128 } });
  expect(engine.getInventorySnapshot()).toMatchObject({ bank: { [item.ore]: 3 }, equipment: { weapon: item.sword } });
  expect(engine.dispatch(accept(quest.work))).toMatchObject({ code: 'QUEST_ALREADY_COMPLETED' });
  expect(engine.dispatch(accept(quest.locked)).ok).toBe(true);
  expect(engine.dispatch(buy(item.bar)).ok).toBe(true);
  engine.dispatch(accept(quest.bounty));
  engine.dispatch({ type: 'SET_SKILL_BAR', skillIds: [skill.strike] });
  engine.dispatch({ type: 'START_COMBAT', monsterId: monster.mob });
  engine.fastForward(10_000);
  expect(engine.getQuestSnapshot().active[quest.bounty]?.progress).toEqual([1, 1]);
  expect(engine.dispatch(turnIn(quest.bounty)).ok).toBe(true);
  expect(engine.dispatch(accept(quest.bounty)).ok).toBe(true);
  expect(engine.getQuestSnapshot().active[quest.bounty]?.progress).toEqual([0, 1]);
  expect(engine.dispatch({ type: 'ABANDON_QUEST', questId: quest.bounty }).events).toContainEqual({ type: 'QUEST_ABANDONED', questId: quest.bounty });
});

it('rechecks prerequisite quests and synchronizes collection on purchase, sale and consumption', () => {
  const engine = scenario((s) => { s.gold = 8; s.classSlots[0]!.xp = xpForLevel(3); });
  expect(engine.dispatch(accept(quest.locked))).toMatchObject({ code: 'QUEST_LOCKED' });
  expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: job.promoted }).ok).toBe(true);
  expect(engine.dispatch(accept(quest.job)).ok).toBe(true);
  engine.dispatch(accept(quest.bounty));
  expect(engine.dispatch(buy()).events).toContainEqual({ type: 'QUEST_PROGRESSED', questId: quest.bounty, objectiveIndex: 1, progress: 1, target: 1 });
  expect(engine.dispatch({ type: 'SELL_ITEM', itemId: item.ore, quantity: 2 }).events).toContainEqual({
    type: 'QUEST_PROGRESSED', questId: quest.bounty, objectiveIndex: 1, progress: 0, target: 1,
  });
});

it.each(['stack', 'bankVersion', 'gold', 'sp', 'xp'] as const)('does not debit turn-in items when %s overflows', (field) => {
  const engine = scenario((s) => {
    s.bank[item.bar] = 1;
    if (field === 'stack') s.bank[item.ore] = Number.MAX_SAFE_INTEGER - 1;
    if (field === 'bankVersion') s.bankVersion = Number.MAX_SAFE_INTEGER - 1;
    if (field === 'gold') s.gold = Number.MAX_SAFE_INTEGER;
    if (field === 'sp' || field === 'xp') s.classSlots[0]![field] = Number.MAX_SAFE_INTEGER;
  });
  expect(engine.dispatch(accept(quest.capacity)).ok).toBe(true);
  const before = engine.exportState();
  expect(engine.dispatch(turnIn(quest.capacity))).toEqual({ ok: false, code: 'CAPACITY_LIMIT', events: [] });
  expect(engine.exportState()).toEqual(before);
});

it('keeps collect progress valid through save and load when required items are equipped', () => {
  const engine = scenario((s) => { s.bank[item.sword] = 1; });
  engine.dispatch(accept(quest.work));
  engine.dispatch({ type: 'EQUIP_ITEM', itemId: item.sword, slot: 'weapon' });
  const state = engine.exportState();
  expect(GameEngine.fromState(state, m15).exportState()).toEqual(state);
  expect(state.quests.active[quest.work]?.progress[m15.quests.get(quest.work)!.objectives[3]!.id]).toBe(1);
  const questSnapshot = engine.getQuestSnapshot();
  expect(Object.isFrozen(questSnapshot)).toBe(true);
  expect(Object.isFrozen(questSnapshot.active[quest.work]?.progress)).toBe(true);
  expect(questSnapshot.active[quest.work]).toEqual({ questId: quest.work, progress: [0, 0, 0, 1] });
});

it('loads lowered quest targets, clamping recorded objectives and recomputing collection from holdings', () => {
  const original = QuestSchema.parse({
    ...m15.quests.get(quest.work),
    objectives: [
      { id: 'm15:objective:kill', legacyIndex: 0, type: 'KILL_MONSTER', monsterId: monster.mob, qty: 10 },
      { id: 'm15:objective:gather', legacyIndex: 1, type: 'GATHER_ACTION', actionId: activity.gather, qty: 10 },
      { id: 'm15:objective:craft', legacyIndex: 2, type: 'CRAFT_ITEM', itemId: item.bar, qty: 10 },
      { id: 'm15:objective:bar', legacyIndex: 3, type: 'COLLECT_ITEM', itemId: item.bar, qty: 10 },
      { id: 'm15:objective:sword', legacyIndex: 4, type: 'COLLECT_ITEM', itemId: item.sword, qty: 2 },
    ],
  });
  const oldRegistry = { ...m15, quests: new Map(m15.quests).set(quest.work, original) };
  const state = new GameEngine(oldRegistry).exportState();
  state.bank[item.bar] = 2;
  state.equipment.weapon = item.sword;
  const progress = Object.fromEntries(original.objectives.map((obj, index) => [obj.id, [9, 8, 7, 2, 0][index]!]));
  state.quests.active[quest.work] = { questId: quest.work, progress };
  const saved = serializeSave(GameEngine.fromState(state, oldRegistry), metadata);
  expect(saved.payload.quests.active[quest.work]?.progress).toEqual(progress);

  const lowered = QuestSchema.parse({ ...original, objectives: original.objectives.map((objective) =>
    objective.type === 'COLLECT_ITEM' && objective.itemId === item.sword
      ? { ...objective, qty: 1, consumeOnTurnIn: false } : { ...objective, qty: 3 }),
  });
  const registry = { ...m15, quests: new Map(m15.quests).set(quest.work, lowered) };
  const restored = deserializeSave(saved, registry);
  expect(restored.getQuestSnapshot().active[quest.work]?.progress).toEqual([3, 3, 3, 2, 1]);
  expect(restored.step(0)).toEqual([]);

  const invalid = restored.exportState();
  delete invalid.quests.active[quest.work]!.progress['m15:objective:sword'];
  expect(() => GameEngine.fromState(invalid, registry)).toThrow('Invalid save reference quests.active');
});

it('reconciles active toggle statuses when a quest level-up auto-learns a higher rank', () => {
  const mainJob = m15.jobs.get(job.main)!;
  const reg = {
    ...m15,
    jobs: new Map(m15.jobs).set(job.main, {
      ...mainJob,
      learnableSkills: mainJob.learnableSkills.map((row) =>
        row.skillId === skill.toggle && row.skillLevel === 2 ? { ...row, requiredLevel: 2, autoLearn: true } : row),
    }),
  };
  const state = new GameEngine(reg, { seed: 1 }).exportState();
  state.gold = 3;
  state.equipment.weapon = item.sword;
  const engine = GameEngine.fromState(state, reg);
  expect(engine.dispatch({ type: 'TOGGLE_SKILL', skillId: skill.toggle, enabled: true }).ok).toBe(true);
  expect(engine.dispatch(accept(quest.work)).ok).toBe(true);
  engine.dispatch(gather); engine.step(400);
  engine.dispatch(craft); engine.step(400);
  const turnInResult = engine.dispatch(turnIn(quest.work));
  expect(turnInResult.ok).toBe(true);
  expect(engine.getUiSnapshot().combat.playerStatuses.map((s) => s.statusId)).toEqual(['m15:status:focus2']);
  const off = engine.dispatch({ type: 'TOGGLE_SKILL', skillId: skill.toggle, enabled: false });
  expect(off.ok).toBe(true);
  expect(engine.getUiSnapshot().combat.playerStatuses).toEqual([]);
  expect(engine.exportState().classSlots[0]!.activeToggles).toEqual([]);
});

it('previews actions without changing state and rechecks the same conditions on dispatch', () => {
  const engine = scenario(s => {
    s.gold = 3;
    s.bank[item.sword] = 1;
    s.classSlots[0]!.sp = 1;
  });
  const before = engine.exportState();
  const equip = { type: 'EQUIP_ITEM', itemId: item.sword, slot: 'weapon' } as const;
  const learn = { type: 'LEARN_SKILL', skillId: skill.mastery } as const;
  const promote = { type: 'PROMOTE_JOB', targetJobId: job.promoted } as const;
  expect(engine.getActionAvailability(learn)).toEqual({ available: false, reason: 'INSUFFICIENT_SP', missingSp: 3 });
  expect(engine.getActionAvailability(buy(item.bar))).toMatchObject({
    available: false, reason: 'ITEM_LOCKED', missingConditions: [{ type: 'QUEST_COMPLETED', questId: quest.work }],
  });
  for (const command of [buy(), accept(quest.work), equip, promote, gather]) {
    expect(engine.getActionAvailability(command)).toEqual({ available: true });
  }
  expect(engine.exportState()).toEqual(before);
  for (const command of [learn, buy(item.bar), craft, accept(quest.locked), turnIn(quest.work)]) {
    const preview = engine.getActionAvailability(command);
    if (preview.available) throw new Error('Expected unavailable action');
    expect(engine.dispatch(command)).toEqual({ ok: false, code: preview.reason, events: [] });
  }
  expect(engine.exportState()).toEqual(before);
  expect(engine.dispatch(buy()).ok).toBe(true);
  expect(engine.dispatch(buy())).toMatchObject({ code: 'INSUFFICIENT_GOLD' });
  expect(engine.getActionAvailability(craft)).toEqual({ available: false, reason: 'INSUFFICIENT_GOLD' });
  expect(engine.dispatch(equip).ok).toBe(true);
  expect(engine.getActionAvailability(equip)).toEqual({ available: false, reason: 'ITEM_NOT_OWNED' });
});

it('only offers soulshots usable with the equipped weapon and a full charge', () => {
  const engine = scenario(s => { s.bank = { [item.sword]: 1, [item.soul]: 2, [item.wrong]: 2, [item.red]: 1 }; });
  expect(engine.getInventorySnapshot().usableSoulshotIds).toEqual([]);
  expect(engine.getInventorySnapshot().hpPotionIds).toEqual([item.red]);
  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: item.sword, slot: 'weapon' }).ok).toBe(true);
  expect(engine.getInventorySnapshot().usableSoulshotIds).toEqual([item.soul]);
  expect(engine.dispatch({ type: 'SELL_ITEM', itemId: item.soul, quantity: 1 }).ok).toBe(true);
  expect(engine.getInventorySnapshot().usableSoulshotIds).toEqual([]);
});

it('rebuilds the active objective index on acceptance, abandonment and turn-in', () => {
  const engine = scenario(s => { s.gold = 20; });
  expect(engine.dispatch(buy()).ok).toBe(true);
  engine.dispatch(accept(quest.bounty));
  const sell = { type: 'SELL_ITEM', itemId: item.ore, quantity: 2 } as const;
  expect(engine.dispatch(sell).events).toContainEqual({
    type: 'QUEST_PROGRESSED', questId: quest.bounty, objectiveIndex: 1, progress: 0, target: 1,
  });
  engine.dispatch({ type: 'ABANDON_QUEST', questId: quest.bounty });
  expect(engine.dispatch(buy()).events.some(event => event.type === 'QUEST_PROGRESSED')).toBe(false);
  expect(engine.dispatch(accept(quest.capacity)).ok).toBe(true);
  expect(engine.dispatch(craft).ok).toBe(true);
  engine.step(400);
  expect(engine.dispatch(turnIn(quest.capacity)).ok).toBe(true);
  expect(engine.dispatch(buy()).events.some(event => event.type === 'QUEST_PROGRESSED')).toBe(false);
});
