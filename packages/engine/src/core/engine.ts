import { EquipmentSlotSchema, SkillIdSchema } from '@lineage/game-data';
import type { GameDataRegistry, UnlockCondition } from '@lineage/game-data';
import { MAX_OFFLINE_MS, TICK_MS } from '../contracts';
import type { CommandResult, EmitEvent, EngineState, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, UiSnapshot } from '../contracts';
import { ModifierPipeline } from '../modifiers/pipeline';
import { parseEngineState } from '../persistence/schema';
import { addItem, canAddItems, getItemQty, getOwnedItemQty, hasAllInputs, removeItem } from '../systems/bank';
import { combatStats, eatFood, newEncounter, tickCombat, tickCooldowns } from '../systems/combat';
import { craftingInterval, tickCrafting } from '../systems/crafting';
import { gatheringInterval, tickGathering } from '../systems/gathering';
import { DeterministicRng } from './prng';
import { levelForXp } from './xp';

export interface GameEngineOptions {
  readonly seed?: number;
  readonly starterJobId?: string;
}

export interface FastForwardOptions {
  readonly maxOfflineMs?: number;
  readonly onProgress?: (fraction: number) => void;
}

function duration(ms: number): number {
  if (!Number.isFinite(ms) || ms > Number.MAX_SAFE_INTEGER - TICK_MS) throw new RangeError('Invalid duration');
  return Math.max(0, ms);
}

function cloneState(state: EngineState): EngineState {
  // EngineState consists only of JSON values, including the serializable PRNG state.
  return JSON.parse(JSON.stringify(state)) as EngineState;
}

function checkRestoredReferences(state: EngineState, registry: GameDataRegistry): void {
  const requireRef = (exists: boolean, field: string, id: string) => {
    if (!exists) throw new Error(`Invalid save reference ${field}: ${id}`);
  };
  requireRef(registry.jobs.has(state.activeJobId), 'activeJobId', state.activeJobId);
  requireRef(Object.hasOwn(state.jobs, state.activeJobId), 'jobs[activeJobId]', state.activeJobId);
  for (const id of Object.keys(state.jobs)) requireRef(registry.jobs.has(id), 'jobs', id);
  for (const id of Object.keys(state.bank)) requireRef(registry.items.has(id), 'bank', id);
  for (const [slot, id] of Object.entries(state.equipment)) requireRef(registry.items.get(id)?.equipSlot === slot, 'equipment', id);
  const foodId = state.combat.autoEatFoodId;
  if (foodId) requireRef(registry.items.get(foodId)?.category === 'food' && Boolean(registry.items.get(foodId)?.healAmount), 'autoEatFoodId', foodId);
  for (const id of Object.keys(state.combat.playerCooldowns)) requireRef(registry.combatSkills.has(id), 'playerCooldowns', id);
  for (const id of Object.keys(state.combat.respawnCooldowns)) requireRef(registry.monsters.has(id), 'respawnCooldowns', id);
  for (const id of Object.keys(state.monstersDefeated)) requireRef(registry.monsters.has(id), 'monstersDefeated', id);
  const action = state.activeActivity;
  if (action?.kind === 'gathering') requireRef(registry.gatheringActions.has(action.actionId), 'actionId', action.actionId);
  if (action?.kind === 'crafting') requireRef(registry.craftingRecipes.has(action.recipeId), 'recipeId', action.recipeId);
  if (action?.kind === 'combat') requireRef(registry.monsters.has(action.monsterId), 'monsterId', action.monsterId);
  if ((action?.kind === 'combat') !== (state.combat.encounter !== null)) throw new Error('Inconsistent combat encounter in save');
  for (const id of Object.keys(state.combat.encounter?.monsterCooldowns ?? {})) requireRef(registry.combatSkills.has(id), 'monsterCooldowns', id);
}

export class GameEngine {
  private state: EngineState;
  private rng: DeterministicRng;
  private readonly modifiers = new ModifierPipeline();

  constructor(private readonly registry: GameDataRegistry, options: GameEngineOptions = {}) {
    const starterJobId = options.starterJobId
      ?? [...registry.jobs.values()].find((job) => job.unlockConditions.length === 0)?.id;
    if (!starterJobId || !registry.jobs.has(starterJobId)) {
      throw new Error('No starter job found in GameDataRegistry');
    }
    this.rng = new DeterministicRng(options.seed ?? 0);
    this.state = {
      rngState: this.rng.getState(), tick: 0, elapsedMs: 0, tickAccumulatorMs: 0, gold: 0,
      skills: { 'core:skill:woodcutting': 0, 'core:skill:smithing': 0, 'core:skill:combat': 0 },
      jobs: { [starterJobId]: 0 }, activeJobId: starterJobId, bank: {}, bankVersion: 0, equipment: {},
      activeActivity: null,
      combat: {
        playerHp: 100, autoEatFoodId: null, autoEatThresholdPct: 0.5,
        playerCooldowns: {}, respawnCooldowns: {}, encounter: null,
      },
      monstersDefeated: {},
    };
    this.state.combat.playerHp = this.playerMaxHp();
  }

  static fromState(state: EngineState, registry: GameDataRegistry): GameEngine {
    const validated = parseEngineState(state);
    checkRestoredReferences(validated, registry);
    const engine = new GameEngine(registry, { starterJobId: validated.activeJobId });
    engine.state = cloneState(validated);
    engine.rng = DeterministicRng.fromState(validated.rngState);
    engine.modifiers.markDirty();
    // Balance updates can change derived health caps while a save is inactive.
    engine.clampPlayerHp();
    const encounter = engine.state.combat.encounter;
    const activity = engine.state.activeActivity;
    if (encounter && activity?.kind === 'combat') {
      const maxHp = registry.monsters.get(activity.monsterId)!.stats.maxHp;
      encounter.monsterHp = Math.min(encounter.monsterHp, maxHp);
    }
    return engine;
  }

  dispatch(command: GameCommand): CommandResult {
    const state = this.state;
    const events: GameEvent[] = [];
    const emit: EmitEvent = (event) => { events.push(event); };
    const fail = (code: string): CommandResult => ({ ok: false, code, events: [] });
    switch (command.type) {
      case 'START_GATHERING': {
        const action = this.registry.gatheringActions.get(command.actionId);
        if (!action) return fail('UNKNOWN_ACTION');
        if (levelForXp(state.skills[action.skillId]) < action.requiredLevel) return fail('LEVEL_REQUIRED');
        this.stashPendingRespawn();
        state.combat.encounter = null;
        state.activeActivity = { kind: 'gathering', actionId: action.id, progressMs: 0 };
        break;
      }
      case 'START_CRAFTING': {
        const recipe = this.registry.craftingRecipes.get(command.recipeId);
        if (!recipe) return fail('UNKNOWN_RECIPE');
        if (levelForXp(state.skills[recipe.skillId]) < recipe.requiredLevel) return fail('LEVEL_REQUIRED');
        if (!hasAllInputs(state, recipe.inputs)) return fail('OUT_OF_MATERIALS');
        if (!canAddItems(state, [{ itemId: recipe.outputItemId, qty: recipe.outputQty }], recipe.inputs.length, recipe.inputs)) {
          return fail('CAPACITY_LIMIT');
        }
        this.stashPendingRespawn();
        state.combat.encounter = null;
        state.activeActivity = { kind: 'crafting', recipeId: recipe.id, progressMs: 0 };
        break;
      }
      case 'START_COMBAT': {
        const monster = this.registry.monsters.get(command.monsterId);
        if (!monster) return fail('UNKNOWN_MONSTER');
        if (state.activeActivity?.kind === 'combat' && state.activeActivity.monsterId === monster.id && state.combat.encounter !== null) {
          break;
        }
        this.stashPendingRespawn();
        const pendingRespawn = state.combat.respawnCooldowns[monster.id] ?? 0;
        delete state.combat.respawnCooldowns[monster.id];
        state.activeActivity = { kind: 'combat', monsterId: monster.id };
        state.combat.encounter = pendingRespawn > 0
          ? { ...newEncounter(0), respawnRemainingMs: pendingRespawn }
          : newEncounter(monster.stats.maxHp);
        break;
      }
      case 'STOP_ACTION': {
        this.stashPendingRespawn();
        if (state.activeActivity) emit({ type: 'ACTION_STOPPED', reason: 'PLAYER_REQUEST' });
        state.activeActivity = null;
        state.combat.encounter = null;
        break;
      }
      case 'EQUIP_ITEM': {
        const item = this.registry.items.get(command.itemId);
        if (!item?.equipSlot || item.equipSlot !== command.slot) return fail('INVALID_EQUIPMENT');
        if (getItemQty(state, item.id) < 1) return fail('ITEM_NOT_OWNED');
        const previous = state.equipment[item.equipSlot];
        if (previous) {
          if (!canAddItems(state, [{ itemId: previous, qty: 1 }], 1, [{ itemId: item.id, qty: 1 }])) {
            return fail('CAPACITY_LIMIT');
          }
        } else if (!Number.isSafeInteger(state.bankVersion + 1)) {
          return fail('CAPACITY_LIMIT');
        }
        removeItem(state, item.id, 1, emit);
        if (previous) addItem(state, previous, 1, emit);
        state.equipment[item.equipSlot] = item.id;
        this.modifiers.markDirty();
        this.clampPlayerHp();
        break;
      }
      case 'UNEQUIP_SLOT': {
        const item = state.equipment[command.slot];
        if (!item) return fail('SLOT_EMPTY');
        if (!canAddItems(state, [{ itemId: item, qty: 1 }])) return fail('CAPACITY_LIMIT');
        addItem(state, item, 1, emit);
        delete state.equipment[command.slot];
        this.modifiers.markDirty();
        this.clampPlayerHp();
        break;
      }
      case 'SET_AUTO_EAT_FOOD': {
        if (!Number.isFinite(command.thresholdPct) || command.thresholdPct < 0 || command.thresholdPct > 1) return fail('INVALID_THRESHOLD');
        const item = command.itemId === null ? null : this.registry.items.get(command.itemId);
        if (command.itemId !== null && (item?.category !== 'food' || !item.healAmount)) return fail('INVALID_FOOD');
        state.combat.autoEatFoodId = command.itemId;
        state.combat.autoEatThresholdPct = command.thresholdPct;
        break;
      }
      case 'EAT_FOOD_NOW': {
        const item = this.registry.items.get(command.itemId);
        if (item?.category !== 'food' || !item.healAmount) return fail('INVALID_FOOD');
        const maxHp = this.playerMaxHp();
        if (!eatFood(state, item, maxHp, this.modifiers, emit)) return fail('CANNOT_EAT_FOOD');
        break;
      }
      case 'SELL_ITEM': {
        const item = this.registry.items.get(command.itemId);
        if (!item) return fail('UNKNOWN_ITEM');
        if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return fail('INVALID_QUANTITY');
        const proceeds = item.sellPrice * command.quantity;
        if (!Number.isSafeInteger(state.gold + proceeds)) return fail('GOLD_OVERFLOW');
        if (!removeItem(state, item.id, command.quantity, emit)) return fail('ITEM_NOT_OWNED');
        if (proceeds > 0) {
          state.gold += proceeds;
          emit({ type: 'GOLD_CHANGED', amount: proceeds });
        }
        break;
      }
      case 'SWITCH_JOB': {
        const job = this.registry.jobs.get(command.jobId);
        if (!job) return fail('UNKNOWN_JOB');
        if (!job.unlockConditions.every((condition) => this.meets(condition))) return fail('JOB_LOCKED');
        state.jobs[job.id] ??= 0;
        state.activeJobId = job.id;
        this.modifiers.markDirty();
        this.clampPlayerHp();
        break;
      }
      default: return fail('UNKNOWN_COMMAND');
    }
    return { ok: true, events };
  }

  step(dtMs: number): GameEvent[] {
    const events: GameEvent[] = [];
    this.advance(duration(dtMs), (event) => { events.push(event); });
    return events;
  }

  fastForward(durationMs: number, options: FastForwardOptions = {}): OfflineSummary {
    const requestedMs = duration(durationMs);
    const maxOfflineMs = duration(options.maxOfflineMs ?? MAX_OFFLINE_MS);
    const simulatedMs = Math.min(requestedMs, maxOfflineMs);
    const summary: OfflineSummary = {
      requestedMs, simulatedMs, ticks: 0, capped: requestedMs > maxOfflineMs,
      itemsGained: {}, itemsConsumed: {}, skillXpGained: {}, jobXpGained: {}, goldGained: 0,
      monstersDefeated: {}, playerDefeated: false, stoppedReason: null,
    };
    summary.ticks = this.advance(simulatedMs, (event) => {
      switch (event.type) {
        case 'ITEM_ADDED': this.increment(summary.itemsGained, event.itemId, event.quantity); break;
        case 'ITEM_REMOVED': this.increment(summary.itemsConsumed, event.itemId, event.quantity); break;
        case 'SKILL_XP_GAINED': this.increment(summary.skillXpGained, event.skillId, event.amount); break;
        case 'JOB_XP_GAINED': this.increment(summary.jobXpGained, event.jobId, event.amount); break;
        case 'GOLD_CHANGED': summary.goldGained += event.amount; break;
        case 'MONSTER_DEFEATED': this.increment(summary.monstersDefeated, event.monsterId, 1); break;
        case 'PLAYER_DEFEATED': summary.playerDefeated = true; break;
        case 'ACTION_STOPPED': summary.stoppedReason = event.reason; break;
      }
    }, options.onProgress);
    return summary;
  }

  getUiSnapshot(): UiSnapshot {
    const state = this.state;
    this.refreshModifiers();
    const stats = combatStats(state, this.registry, this.modifiers);
    const activity = state.activeActivity;
    const encounter = state.combat.encounter;
    const monsterId = activity?.kind === 'combat' ? activity.monsterId : null;
    const skills = Object.fromEntries(SkillIdSchema.options.map((id) => [id, { level: levelForXp(state.skills[id]), xp: state.skills[id] }])) as UiSnapshot['skills'];
    let actionProgress: UiSnapshot['actionProgress'] = null;
    if (activity?.kind === 'gathering') {
      actionProgress = { progressMs: activity.progressMs, intervalMs: gatheringInterval(this.registry.gatheringActions.get(activity.actionId)!, this.modifiers) };
    } else if (activity?.kind === 'crafting') {
      actionProgress = { progressMs: activity.progressMs, intervalMs: craftingInterval(this.registry.craftingRecipes.get(activity.recipeId)!, this.modifiers) };
    }
    return {
      tick: state.tick, gold: state.gold, bankVersion: state.bankVersion, activeJobId: state.activeJobId,
      jobLevel: levelForXp(state.jobs[state.activeJobId] ?? 0), skills, actionProgress,
      activeActivity: activity ? { ...activity } : null,
      combat: {
        playerHp: state.combat.playerHp, playerMaxHp: stats.maxHp, monsterId,
        monsterHp: encounter?.monsterHp ?? 0,
        monsterMaxHp: monsterId ? this.registry.monsters.get(monsterId)!.stats.maxHp : 0,
        respawnRemainingMs: encounter?.respawnRemainingMs ?? 0,
        playerAttackMs: encounter?.playerAttackMs ?? 0, playerAttackIntervalMs: stats.attackIntervalMs,
      },
    };
  }

  getInventorySnapshot(): InventorySnapshot {
    return Object.freeze({
      bankVersion: this.state.bankVersion,
      bank: Object.freeze({ ...this.state.bank }),
      equipment: Object.freeze({ ...this.state.equipment }),
    });
  }

  exportState(): EngineState { return cloneState({ ...this.state, rngState: this.rng.getState() }); }

  private playerMaxHp(): number {
    this.refreshModifiers();
    return combatStats(this.state, this.registry, this.modifiers).maxHp;
  }

  private clampPlayerHp(): void { this.state.combat.playerHp = Math.min(this.state.combat.playerHp, this.playerMaxHp()); }

  private stashPendingRespawn(): void {
    const activity = this.state.activeActivity;
    const encounter = this.state.combat.encounter;
    if (activity?.kind === 'combat' && encounter && encounter.respawnRemainingMs > 0) {
      this.state.combat.respawnCooldowns[activity.monsterId] = encounter.respawnRemainingMs;
    }
  }

  private meets(condition: UnlockCondition): boolean {
    switch (condition.type) {
      case 'SKILL_LEVEL': return levelForXp(this.state.skills[condition.skillId]) >= condition.minLevel;
      case 'JOB_LEVEL':
        return Object.hasOwn(this.state.jobs, condition.jobId)
          && levelForXp(this.state.jobs[condition.jobId]!) >= condition.minLevel;
      case 'ITEM_OWNED': return getOwnedItemQty(this.state, condition.itemId) >= condition.qty;
    }
  }

  private refreshModifiers(): void {
    if (!this.modifiers.needsRebuild) return;
    const jobMods = this.registry.jobs.get(this.state.activeJobId)!.passiveModifiers;
    const equipmentMods = EquipmentSlotSchema.options.flatMap((slot) => {
      const id = this.state.equipment[slot];
      return id ? (this.registry.items.get(id)?.modifiers ?? []) : [];
    });
    this.modifiers.rebuild([...jobMods, ...equipmentMods]);
  }

  private increment<Key extends string>(target: Partial<Record<Key, number>>, key: Key, amount: number): void {
    target[key] = (target[key] ?? 0) + amount;
  }

  private advance(ms: number, emit: EmitEvent, onProgress?: (fraction: number) => void): number {
    const totalMs = this.state.tickAccumulatorMs + ms;
    let ticks = Math.floor(totalMs / TICK_MS);
    let remainder = totalMs - ticks * TICK_MS;
    if (remainder >= TICK_MS) {
      ticks += 1;
      remainder = 0;
    } else if (remainder <= 0) {
      remainder = 0;
    }
    if (!Number.isSafeInteger(this.state.elapsedMs + ticks * TICK_MS)) throw new RangeError('Elapsed time overflow');
    this.state.tickAccumulatorMs = remainder;
    for (let tick = 1; tick <= ticks; tick++) {
      this.stepOneTick(emit);
      if (onProgress && tick % 5000 === 0 && tick < ticks) onProgress(tick / ticks);
    }
    onProgress?.(1);
    return ticks;
  }

  private stepOneTick(emit: EmitEvent): void {
    const state = this.state;
    state.tick++;
    state.elapsedMs += TICK_MS;
    tickCooldowns(state.combat.playerCooldowns);
    tickCooldowns(state.combat.respawnCooldowns);
    const activity = state.activeActivity;
    if (!activity) return;
    this.refreshModifiers();
    switch (activity.kind) {
      case 'gathering': tickGathering(state, activity, this.registry.gatheringActions.get(activity.actionId)!, this.modifiers, this.rng, emit); break;
      case 'crafting': tickCrafting(state, activity, this.registry.craftingRecipes.get(activity.recipeId)!, this.modifiers, emit); break;
      case 'combat': tickCombat(state, this.registry.monsters.get(activity.monsterId)!, this.registry, this.modifiers, this.rng, emit); break;
    }
  }
}
