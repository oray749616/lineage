import { EquipmentSlotSchema, NamespacedIdSchema } from '@lineage/game-data';
import { z } from 'zod';
import { MONSTER_RESPAWN_MS, TICK_MS } from '../contracts';
import type { EngineState } from '../contracts';

export const CounterSchema = z.number().int().safe().nonnegative();
const XpSchema = z.number().finite().nonnegative();
const U32Schema = z.number().int().min(0).max(0xffffffff);

export const EngineStateSchema = z.object({
  rngState: z.tuple([U32Schema, U32Schema, U32Schema, U32Schema]).refine((state) => state.some((value) => value !== 0)),
  tick: CounterSchema,
  elapsedMs: CounterSchema,
  tickAccumulatorMs: z.number().finite().nonnegative().lt(TICK_MS),
  gold: CounterSchema,
  skills: z.object({ 'core:skill:woodcutting': XpSchema, 'core:skill:smithing': XpSchema, 'core:skill:combat': XpSchema }).strict(),
  jobs: z.record(NamespacedIdSchema, XpSchema),
  activeJobId: NamespacedIdSchema,
  bank: z.record(NamespacedIdSchema, CounterSchema.min(1)),
  bankVersion: CounterSchema,
  equipment: z.record(EquipmentSlotSchema, NamespacedIdSchema),
  activeActivity: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('gathering'), actionId: NamespacedIdSchema, progressMs: CounterSchema }).strict(),
    z.object({ kind: z.literal('crafting'), recipeId: NamespacedIdSchema, progressMs: CounterSchema }).strict(),
    z.object({ kind: z.literal('combat'), monsterId: NamespacedIdSchema }).strict(),
  ]).nullable(),
  combat: z.object({
    playerHp: CounterSchema.min(1),
    autoEatFoodId: NamespacedIdSchema.nullable(),
    autoEatThresholdPct: z.number().min(0).max(1),
    playerCooldowns: z.record(NamespacedIdSchema, CounterSchema.min(1)),
    respawnCooldowns: z.record(NamespacedIdSchema, CounterSchema.min(1).max(MONSTER_RESPAWN_MS).multipleOf(TICK_MS)),
    encounter: z.object({
      monsterHp: CounterSchema,
      respawnRemainingMs: CounterSchema.max(MONSTER_RESPAWN_MS).multipleOf(TICK_MS),
      playerAttackMs: CounterSchema,
      monsterAttackMs: CounterSchema,
      monsterCooldowns: z.record(NamespacedIdSchema, CounterSchema.min(1)),
    }).strict().refine((encounter) => (encounter.monsterHp === 0) === (encounter.respawnRemainingMs > 0), {
      message: 'Monster HP and respawn state disagree',
    }).nullable(),
  }).strict(),
  monstersDefeated: z.record(NamespacedIdSchema, CounterSchema.min(1)),
}).strict().refine((state) => state.tick * TICK_MS === state.elapsedMs, { message: 'Tick and elapsed time disagree' });

export function parseEngineState(input: unknown): EngineState {
  return EngineStateSchema.parse(input);
}
