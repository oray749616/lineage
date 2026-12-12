import { expect, test } from 'bun:test';
import { MAX_OFFLINE_MS } from '@lineage/engine';
import type { GameCommand } from '@lineage/engine';
import { loadCoreGameData } from '@lineage/game-data';
import { EngineWorkerHost } from '../src/worker/engine-host';
import type { WorkerMessage, WorkerRequest } from '../src/worker/protocol';

const { registry } = loadCoreGameData();
function setup(snapshotPushIntervalMs = 100) {
  let time = 0;
  const messages: WorkerMessage[] = [];
  const host = new EngineWorkerHost({ registry, now: () => time, postMessage: m => messages.push(m), snapshotPushIntervalMs });
  const send = (req: WorkerRequest) => host.handle(req);
  const create = () => send({ type: 'NEW_GAME', requestId: 'create', nowMs: time, characterName: ' Ranger ', raceId: 'core:race:human', starterJobId: 'core:job:human_fighter', seed: 101 });
  const of = <T extends WorkerMessage['type']>(type: T) => messages.filter((m): m is Extract<WorkerMessage, { type: T }> => m.type === type);
  const command = (cmd: GameCommand) => { send({ type: 'DISPATCH', requestId: 'cmd', command: cmd }); return of('COMMAND_RESULT').at(-1)!; };
  return { create, send, messages, of, command, advance: (ms: number) => { time += ms; return host.tick(); } };
}

test('create publishes full projections and an initial revision-1 save', () => {
  const h = setup(); h.create();
  expect(h.messages.map(m => m.type)).toEqual(['SESSION_LOADED', 'SAVE_SNAPSHOT']);
  const loaded = h.of('SESSION_LOADED')[0]!;
  expect(loaded).toMatchObject({ requestId: 'create', characterName: 'Ranger', revision: 1, offlineSummary: null });
  expect(loaded.inventory.bankVersion).toBe(loaded.ui.bankVersion);
  expect(loaded.character.classSlots[0]!.jobId).toBe(loaded.ui.activeJobId);
  expect(loaded.quests.active).toEqual({});
  expect(h.of('SAVE_SNAPSHOT')[0]).toMatchObject({ requestId: 'create', reason: 'init', envelope: { updatedAt: 0, revision: 1 } });
});

test('new game defaults the seed to the creation clock but respects an explicit seed', () => {
  const h = setup();
  const create = (nowMs: number, seed?: number) => {
    h.send({ type: 'NEW_GAME', characterName: 'A', raceId: 'core:race:human', starterJobId: 'core:job:human_fighter', requestId: 'new', nowMs, seed });
    return h.of('SAVE_SNAPSHOT').at(-1)!.envelope.payload.rngState;
  };
  expect(create(123)).toEqual(create(456, 123));
  expect(create(123)).not.toEqual(create(456));
});

test('throttle snapshots but buffer events; only send heavy projections when dirty', () => {
  const h = setup(1000); h.create();
  const started = h.command({ type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' });
  expect(started).toMatchObject({ requestId: 'cmd', result: { ok: true } });
  expect(started.inventory).toBeUndefined();
  h.advance(999); expect(h.of('TICK_UPDATE')).toHaveLength(0);
  h.advance(1);
  expect(h.of('TICK_UPDATE')[0]?.ui.tick).toBe(10);
  expect(h.of('TICK_UPDATE')[0]?.character).toBeUndefined();
  h.advance(1000); h.advance(600); h.advance(400);
  const reward = h.of('TICK_UPDATE').at(-1)!;
  expect(reward.events.some(e => e.type === 'ITEM_ADDED')).toBe(true);
  expect(reward.inventory?.bank['core:item:copper_ore']).toBe(1);
  expect(reward.inventory?.bankVersion).toBe(reward.ui.bankVersion);
  const sold = h.command({ type: 'SELL_ITEM', itemId: 'core:item:copper_ore', quantity: 1 });
  expect(sold.inventory?.bankVersion).toBeGreaterThan(reward.ui.bankVersion);
  const failed = h.command({ type: 'SELL_ITEM', itemId: 'core:item:copper_ore', quantity: 1 });
  expect(failed.result.ok).toBe(false);
  expect(failed.inventory).toBeUndefined();
  const pref = h.command({ type: 'SET_AUTO_MP_POTION', thresholdPct: 0.8, itemId: null });
  expect(pref.character?.combatPreferences.autoMpThresholdPct).toBe(0.8);
  const questId = 'core:quest:milestone_01_first_hunt';
  expect(h.command({ type: 'ACCEPT_QUEST', questId }).quests?.active[questId]).toBeDefined();
  h.command({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  for (let i = 0; i < 40 && !h.of('TICK_UPDATE').some(m => m.ui.classXp > 0); i++) h.advance(1000);
  const kill = h.of('TICK_UPDATE').find(m => m.events.some(e => e.type === 'CLASS_XP_GAINED'))!;
  expect(kill.character?.classSlots[0]!.xp).toBe(kill.ui.classXp);
  expect(kill.quests?.active[questId]?.progress).toEqual([1]);
});

test('load catches up, reports progress to 1 and caps a 30-hour gap at 24 hours', () => {
  const h = setup(); h.create();
  const envelope = h.of('SAVE_SNAPSHOT')[0]!.envelope;
  const duration = 30 * 3600_000;
  h.send({ type: 'LOAD_SAVE', requestId: 'load', envelope, nowMs: duration });
  expect(h.of('OFFLINE_PROGRESS').length).toBeGreaterThan(2);
  expect(h.of('OFFLINE_PROGRESS').at(-1)).toMatchObject({ fraction: 1, requestedMs: duration, simulatedMs: MAX_OFFLINE_MS });
  expect(h.of('SESSION_LOADED').at(-1)?.offlineSummary).toMatchObject({ capped: true, requestedMs: duration, simulatedMs: MAX_OFFLINE_MS });
  expect(h.of('SAVE_SNAPSHOT').at(-1)).toMatchObject({ requestId: 'load', envelope: { revision: 2, updatedAt: duration, payload: { elapsedMs: MAX_OFFLINE_MS } } });
});

test('save advances through timestamp including partial ticks; old timestamps cannot rewind it', () => {
  const h = setup(); h.create();
  h.advance(120);
  h.send({ type: 'REQUEST_SAVE', requestId: 'save', nowMs: 345, reason: 'visibility' });
  const save = h.of('SAVE_SNAPSHOT').at(-1)!;
  expect(save).toMatchObject({ requestId: 'save', envelope: { updatedAt: 345, payload: { tick: 3, tickAccumulatorMs: 45 } } });
  h.send({ type: 'LOAD_SAVE', requestId: 'load', envelope: save.envelope, nowMs: 100 });
  expect(h.of('SESSION_LOADED').at(-1)?.revision).toBe(save.envelope.revision);
  expect(h.of('SAVE_SNAPSHOT')).toHaveLength(2);
  h.send({ type: 'REQUEST_SAVE', nowMs: 340, reason: 'autosave' });
  expect(h.of('SAVE_SNAPSHOT').at(-1)?.envelope.updatedAt).toBe(345);
  h.send({ type: 'REQUEST_SAVE', nowMs: 405, reason: 'manual' });
  expect(h.of('SAVE_SNAPSHOT').at(-1)?.envelope.payload).toMatchObject({ tick: 4, tickAccumulatorMs: 5 });
});

test('background threshold uses aggregate mode; summary and persistence start at one minute', () => {
  const h = setup(); h.create(); h.advance(4_999);
  expect(h.of('OFFLINE_PROGRESS')).toHaveLength(0);
  h.advance(5_000);
  expect(h.of('OFFLINE_PROGRESS').at(-1)?.fraction).toBe(1);
  expect(h.of('OFFLINE_SUMMARY')).toHaveLength(0);
  h.advance(60_000);
  expect(h.of('OFFLINE_SUMMARY')[0]?.summary.simulatedMs).toBe(60_000);
  expect(h.of('SAVE_SNAPSHOT').at(-1)?.envelope.payload.tick).toBe(699);
});

test('explicit simulation adds virtual duration once without shifting wall-clock stamp', () => {
  const h = setup(); h.create();
  h.send({ type: 'SIMULATE_OFFLINE', requestId: 'dev', durationMs: 120_000, maxOfflineMs: 60_000, nowMs: 130 });
  expect(h.of('OFFLINE_SUMMARY')[0]?.summary.capped).toBe(true);
  expect(h.of('SAVE_SNAPSHOT').at(-1)).toMatchObject({ requestId: 'dev', envelope: { updatedAt: 130, payload: { tick: 601, tickAccumulatorMs: 30 } } });
  h.advance(230);
  expect(h.of('TICK_UPDATE').at(-1)?.ui.tick).toBe(602);
});

test('bad checksum fails closed; reset cannot leak buffered events or write previous session', () => {
  const h = setup(); h.create();
  const bad = { ...h.of('SAVE_SNAPSHOT')[0]!.envelope, checksum: 'fnv1a64:0000000000000000' };
  h.send({ type: 'LOAD_SAVE', requestId: 'bad', nowMs: 100_000, envelope: bad });
  expect(h.of('SESSION_ERROR').at(-1)).toMatchObject({ requestId: 'bad', code: 'SAVE_INVALID' });
  h.advance(60_000);
  expect(h.of('SAVE_SNAPSHOT')).toHaveLength(1);
  h.create(); h.send({ type: 'RESET_SESSION', requestId: 'reset' }); h.advance(100_000);
  expect(h.of('TICK_UPDATE')).toHaveLength(0);
  h.send({ type: 'REQUEST_SAVE', requestId: 'empty', nowMs: 200_000, reason: 'manual' });
  expect(h.of('SESSION_ERROR').at(-1)).toMatchObject({ requestId: 'empty', code: 'NOT_READY' });
});

test('snapshot deadlines stay aligned when worker timers run a millisecond late or early', () => {
  const h = setup();
  h.create();
  expect(h.advance(101)).toBe(99);
  expect(h.advance(99)).toBe(100);
  expect(h.advance(99)).toBe(1);
  expect(h.advance(1)).toBe(100);
  expect(h.of('TICK_UPDATE').map(m => m.ui.tick)).toEqual([1, 2, 3]);
});

test('attack meters advance through a skill change and restart independently on confirmed actions', () => {
  const h = setup();
  h.send({ type: 'NEW_GAME', requestId: 'mage', characterName: 'Mage', nowMs: 0,
    raceId: 'core:race:elf', starterJobId: 'core:job:elven_mystic', seed: 2 });
  let previous = h.command({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' }).attackBeats;
  for (let tick = 1; tick <= 318; tick++) {
    h.advance(100);
    const { attackBeats, events, ui } = h.of('TICK_UPDATE').at(-1)!;
    for (const actor of ['player', 'monster'] as const) {
      const beat = attackBeats[actor];
      const before = previous[actor];
      if (ui.combat.respawnRemainingMs > 0) {
        expect(beat).toBeNull();
      } else if (!before || events.some(e => e.type === 'COMBAT_ACTION' && e.actor === actor)) {
        expect(beat?.cycleTick).toBe(tick);
      } else {
        expect(beat?.cycleTick).toBe(before.cycleTick);
        expect(beat!.fraction).toBeGreaterThanOrEqual(before.fraction);
      }
    }
    if (tick === 314) {
      // Self Heal becomes ready during Wind Strike. Its longer cast stretches the remaining fill.
      expect(ui.combat).toMatchObject({ playerActionMs: 642, playerActionIntervalMs: 1023 });
      expect(attackBeats.player!.fraction).toBeGreaterThan(previous.player!.fraction);
      expect(attackBeats.player!.fraction).toBeLessThan(1);
    }
    if (tick === 318) {
      expect(events).toContainEqual({ type: 'COMBAT_ACTION', actor: 'player', skillId: 'core:cskill:self_heal' });
      expect(attackBeats.player!.fraction).toBeCloseTo(19 / 605);
    }
    previous = attackBeats;
  }
  expect(h.command({ type: 'STOP_ACTION' }).attackBeats).toEqual({ player: null, monster: null });
});

test('flushes tick events before a command without shifting the next snapshot deadline', () => {
  const h = setup();
  h.create();
  h.command({ type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' });
  h.advance(50);
  h.send({ type: 'REQUEST_SAVE', reason: 'manual', nowMs: 50 });
  h.send({ type: 'LOAD_SAVE', requestId: 'load', nowMs: 50, envelope: h.of('SAVE_SNAPSHOT').at(-1)!.envelope });
  h.advance(2500);
  h.advance(50);
  const sold = h.command({ type: 'SELL_ITEM', itemId: 'core:item:copper_ore', quantity: 1 });
  expect(sold.result.events[0]?.type).toBe('ITEM_REMOVED');
  expect(h.messages.at(-2)).toMatchObject({ type: 'TICK_UPDATE', ui: { tick: 26 } });
  expect(h.of('TICK_UPDATE').at(-1)!.events[0]?.type).toBe('ITEM_ADDED');
  h.advance(50);
  expect(h.messages.at(-1)).toMatchObject({ type: 'TICK_UPDATE', events: [] });
});

test('a backup must pass the same validation and saves above the damaged revision even with no elapsed time', () => {
  const h = setup();
  h.create();
  const envelope = h.of('SAVE_SNAPSHOT')[0]!.envelope;
  const load = { type: 'LOAD_SAVE', requestId: 'backup', nowMs: 0, restoreRevision: 7 } as const;
  h.send({ ...load, envelope: { ...envelope, checksum: 'fnv1a64:1234567812345678' } });
  expect(h.messages.at(-1)).toMatchObject({ type: 'SESSION_ERROR', code: 'SAVE_INVALID' });
  h.send({ ...load, envelope });
  expect(h.messages.at(-1)).toMatchObject({ type: 'SAVE_SNAPSHOT', envelope: { revision: 8, payload: envelope.payload } });
});

test('batch previews are read-only and idle tick bundles omit unchanged attributes and skills', () => {
  const h = setup();
  h.create();
  h.send({ type: 'PREVIEW_ACTIONS', requestId: 'actions', commands: {
    copper: { type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' },
    smelt: { type: 'START_CRAFTING', recipeId: 'core:recipe:bronze_ingot' },
    knight: { type: 'PROMOTE_JOB', targetJobId: 'core:job:knight' },
  } });
  expect(h.of('ACTION_PREVIEWS')[0]).toMatchObject({ requestId: 'actions', previews: {
    copper: { available: true },
    smelt: { available: false, reason: 'OUT_OF_MATERIALS' },
    knight: { available: false, reason: 'JOB_LOCKED', missingConditions: expect.arrayContaining([
      expect.objectContaining({ type: 'QUEST_COMPLETED' }),
    ]) },
  } });
  h.advance(100);
  const ui = h.of('TICK_UPDATE')[0]!.ui;
  expect(ui.activeActivity).toBeNull();
  expect(ui.primaryStats).toBeUndefined();
  expect(ui.derivedStats).toBeUndefined();
  expect(ui.skills).toBeUndefined();
  h.command({ type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' });
  h.advance(2600);
  expect(h.of('TICK_UPDATE').at(-1)!.ui.skills?.['core:skill:mining'].xp).toBeGreaterThan(0);
  h.advance(100);
  expect(h.of('TICK_UPDATE').at(-1)!.ui.skills).toBeUndefined();
});
