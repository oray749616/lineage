import { expect, test } from 'bun:test';
import { computeChecksum, GameEngine, serializeSave } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { decodeSaveCode, encodeSaveCode, MAX_CODE_LENGTH, MAX_SAVE_BYTES } from '../src/storage/save-code';
import { EngineWorkerHost } from '../src/worker/engine-host';
import { inspectSave } from '../src/worker/inspect-save';
import { GAME_VERSION, type WorkerMessage } from '../src/worker/protocol';

const { registry } = getCoreGameData();
const engine = new GameEngine(registry, { seed: 101 });
const questId = 'core:quest:milestone_01_first_hunt';
engine.dispatch({ type: 'ACCEPT_QUEST', questId });
engine.dispatch({ type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' });
engine.step(5500);
const save = serializeSave(engine, { updatedAt: 2000, revision: 123, gameVersion: GAME_VERSION, characterName: '远行者小岚' });
const unpack = async (code: string) => inspectSave(await decodeSaveCode(code), registry);
const rawCode = (text: string) => Buffer.from(Bun.gzipSync(text)).toString('base64');
const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object'
    ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v);

test('Gzip + Base64 preserves a Chinese v4 character with inventory, quest and current activity', async () => {
  expect(save.payload.quests.active[questId]).toBeDefined();
  expect(save.payload.bank['core:item:copper_ore']).toBeGreaterThan(0);
  expect(save.summary.activeActionId).toBe('core:action:mine_copper_ore');
  const code = await encodeSaveCode(save);
  expect(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Buffer.from(code, 'base64'))))).toEqual(save);
  expect((await unpack(' ' + code + '\n')).envelope).toEqual(save);
  const forged = { ...save, summary: { ...save.summary, gold: 99999, totalLevel: 999, activeActionId: null } };
  expect((await unpack(await encodeSaveCode(forged))).envelope).toEqual(save);
});

test('v1 to v3 share engine migrations and do not double-apply legacy XP conversion', async () => {
  const job = 'core:job:human_fighter';
  const legacy = {
    rngState: [1, 2, 3, 4], tick: 3, elapsedMs: 300, tickAccumulatorMs: 0, gold: 7,
    skills: { 'core:skill:woodcutting': 25, 'core:skill:smithing': 10, 'core:skill:combat': 120 },
    activeJobId: job, jobs: { [job]: 90 }, bank: {}, bankVersion: 1, equipment: {}, activeActivity: null,
    combat: { playerHp: 10, autoEatFoodId: null, autoEatThresholdPct: 0.7, playerCooldowns: {}, respawnCooldowns: {}, encounter: null },
    monstersDefeated: {},
  };
  const payload = { ...save.payload, quests: { active: { [questId]: { questId, progress: [0] } }, completed: {} } };
  for (const schemaVersion of [1, 2, 3]) {
    const data = schemaVersion === 1 ? legacy : payload;
    const code = rawCode(JSON.stringify({ ...save, schemaVersion, contentVersion: undefined, payload: data, checksum: computeChecksum(canonical(data)) }));
    const { envelope } = await unpack(code);
    expect(envelope.schemaVersion).toBe(4);
    expect(envelope.updatedAt).toBe(save.updatedAt);
    if (schemaVersion === 1) expect(envelope.payload.skills['core:skill:mining']).toBe(100);
    else expect(envelope.payload.quests.active).toEqual(save.payload.quests.active);
    expect((await unpack(await encodeSaveCode(envelope))).envelope).toEqual(envelope);
  }
});

test('distinguishes broken Base64, truncated Gzip, invalid JSON, unsupported schemas, checksums, structure and IDs', async () => {
  const code = await encodeSaveCode(save);
  const invalid = { ...save.payload, bank: { 'core:item:absent': 1 } };
  for (const [input, expected] of [
    ['', 'CODE_BASE64'], ['not a code', 'CODE_BASE64'], [code.slice(1), 'CODE_BASE64'],
    [code.slice(0, -4), 'CODE_GZIP'], ['aaaa', 'CODE_GZIP'], [rawCode('{'), 'CODE_JSON'],
    [rawCode('{}'), 'SAVE_INVALID'], [await encodeSaveCode({ ...save, schemaVersion: 99 }), 'CODE_VERSION'],
    [await encodeSaveCode({ ...save, payload: { ...save.payload, gold: 10000 } }), 'CODE_CHECKSUM'],
    [await encodeSaveCode({ ...save, payload: invalid, checksum: computeChecksum(canonical(invalid)) }), 'CODE_REFERENCE'],
    ['A'.repeat(MAX_CODE_LENGTH + 1), 'CODE_TOO_LARGE'], [rawCode('x'.repeat(MAX_SAVE_BYTES + 1)), 'CODE_TOO_LARGE'],
  ] as const) await expect(unpack(input)).rejects.toThrow(expected);
});

test('successful and failed inspections leave the running Worker, clock and revision untouched', () => {
  const messages: WorkerMessage[] = [];
  const host = new EngineWorkerHost({ registry, postMessage: m => messages.push(m), now: () => 9999999 });
  host.handle({ type: 'LOAD_SAVE', envelope: save, requestId: 'a', nowMs: save.updatedAt });
  messages.length = 0;
  for (const input of ['{}', { ...save, summary: { ...save.summary, characterName: '另一个人' }, updatedAt: 0 }]) {
    host.handle({ type: 'INSPECT_SAVE', input, requestId: 'read' });
  }
  expect(messages.map(m => m.type)).toEqual(['SAVE_INSPECTED', 'SAVE_INSPECTED']);
  host.handle({ type: 'REQUEST_SAVE', reason: 'manual', nowMs: save.updatedAt });
  expect(messages.at(-1)).toMatchObject({ type: 'SAVE_SNAPSHOT', envelope: { ...save, revision: save.revision + 1 } });
});

test('streams compressed input across many chunks, rejects oversized exports, invalid UTF-8 and a bad trailer', async () => {
  const big = { ...save, gameVersion: Array.from({ length: 20000 }, (_, i) => i.toString(36)).join('-') };
  const code = await encodeSaveCode(big);
  expect(code.length).toBeGreaterThan(8192);
  expect((await unpack(code)).envelope).toEqual(big);
  const corrupt = Buffer.from(code, 'base64');
  corrupt[corrupt.length - 1] = 255;
  await expect(unpack(corrupt.toString('base64'))).rejects.toThrow('CODE_GZIP');
  const invalidUtf8 = Buffer.from(Bun.gzipSync(Uint8Array.of(0xff, 0xfe))).toString('base64');
  await expect(unpack(invalidUtf8)).rejects.toThrow('CODE_JSON');
  await expect(encodeSaveCode({ ...save, gameVersion: 'x'.repeat(MAX_SAVE_BYTES) })).rejects.toThrow('CODE_TOO_LARGE');
});
