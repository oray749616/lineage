import { NamespacedIdSchema, type GameDataRegistry } from '@lineage/game-data';
import { z } from 'zod';
import { CURRENT_SCHEMA_VERSION } from '../contracts';
import type { EngineState, SaveEnvelope, SaveMetadata } from '../contracts';
import { GameEngine } from '../core/engine';
import { CounterSchema, parseEngineState } from './schema';

const MetadataSchema = z.object({
  schemaVersion: CounterSchema.min(1),
  gameVersion: z.string().min(1),
  revision: CounterSchema,
  updatedAt: CounterSchema,
  checksum: z.string().regex(/^fnv1a64:[0-9a-f]{16}$/),
  summary: z.object({
    characterName: z.string().trim().min(1), totalLevel: CounterSchema, gold: CounterSchema,
    activeActionId: NamespacedIdSchema.nullable(), playTimeSec: CounterSchema,
  }).strict(),
  payload: z.unknown(),
}).strict();

const migrations: Partial<Record<number, (payload: unknown) => unknown>> = {};

function canonicalizeJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const fields = Object.keys(object).sort().flatMap((key) => object[key] === undefined
      ? [] : [`${JSON.stringify(key)}:${canonicalizeJson(object[key])}`]);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** FNV-1a over UTF-16LE code units. Detects accidental corruption, not tampering by a party that can recompute it. */
export function computeChecksum(serialized: string): string {
  const prime = 0x100000001b3n;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < serialized.length; index++) {
    const code = serialized.charCodeAt(index);
    hash = BigInt.asUintN(64, (hash ^ BigInt(code & 0xff)) * prime);
    hash = BigInt.asUintN(64, (hash ^ BigInt(code >>> 8)) * prime);
  }
  return `fnv1a64:${hash.toString(16).padStart(16, '0')}`;
}

export function serializeSave(engine: GameEngine, metadata: SaveMetadata): SaveEnvelope {
  const payload = parseEngineState(engine.exportState());
  const view = engine.getUiSnapshot();
  const activity = payload.activeActivity;
  const activeActionId = activity?.kind === 'gathering' ? activity.actionId
    : activity?.kind === 'crafting' ? activity.recipeId : activity?.kind === 'combat' ? activity.monsterId : null;
  const envelope: SaveEnvelope = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    gameVersion: metadata.gameVersion,
    revision: metadata.revision,
    updatedAt: metadata.updatedAt,
    checksum: computeChecksum(canonicalizeJson(payload)),
    summary: {
      characterName: metadata.characterName,
      totalLevel: Object.values(view.skills).reduce((total, skill) => total + skill.level, 0),
      gold: payload.gold, activeActionId, playTimeSec: Math.floor(payload.elapsedMs / 1000),
    },
    payload,
  };
  MetadataSchema.parse(envelope);
  return envelope;
}

export function deserializeSave(input: unknown, registry: GameDataRegistry): GameEngine {
  const envelope = MetadataSchema.parse(input);
  if (envelope.schemaVersion > CURRENT_SCHEMA_VERSION) throw new Error(`Unsupported save version: ${envelope.schemaVersion}`);
  if (computeChecksum(canonicalizeJson(envelope.payload)) !== envelope.checksum) throw new Error('Save checksum mismatch');
  let payload: unknown = envelope.payload;
  for (let version = envelope.schemaVersion; version < CURRENT_SCHEMA_VERSION; version++) {
    const migrate = migrations[version];
    if (!migrate) throw new Error(`No migration for save version ${version}`);
    payload = migrate(payload);
  }
  const state: EngineState = parseEngineState(payload);
  return GameEngine.fromState(state, registry);
}
