import { EquipmentSlotSchema, SkillIdSchema, type GameDataRegistry } from '@lineage/game-data';
import { MAX_OFFLINE_MS, TICK_MS } from '../contracts';
import type { ActionAvailability, ActionPlan, ActiveStatusInstance, CharacterSnapshot, CommandResult, EmitEvent, EngineState, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, PreviewCommand, QuestSnapshot, UiSnapshot } from '../contracts';
import { buildModifierContext, ModifierPipeline } from '../modifiers/pipeline';
import { parseEngineState } from '../persistence/schema';
import { checkRestoredReferences } from '../persistence/validation';
import { activeClass, addSubclass, certificationCounts, claimCertification, newClassSlot, preparePromotion, switchClassSlot } from '../systems/classes';
import { prepareEquip, prepareUnequip } from '../systems/equipment';
import { preparePurchase, sellItem } from '../systems/shop';
import { isCastable, prepareLearning, setToggle } from '../systems/skills';
import { handlePlayerDefeated, newEncounter, tickCombat, tickCooldowns, tickRegen } from '../systems/combat/combat';
import { combatStats, effectiveMonsterStats } from '../systems/combat/stats';
import { projectCharacter, projectInventory, projectQuests, projectUi } from '../projections/snapshots';
import { hasConsumableEffect, useConsumable } from '../systems/combat/supplies';
import { craftingBlocker, tickCrafting } from '../systems/crafting';
import { tickGathering } from '../systems/gathering';
import { abandonQuest, normalizeQuestProgress, prepareAcceptQuest, prepareTurnInQuest } from '../systems/quests';
import { collectStatusModifiers, hasControl, tickTargetStatuses } from '../systems/status';
import { DeterministicRng } from './prng';
import { autoLearnForSlot, levelForXp } from './xp';

const TIME_SCALE = 1_000;
const TICK_UNITS = TICK_MS * TIME_SCALE;

/** 创建新角色引擎实例时的初始化参数（默认选注册表中第一个种族及其首个 0 转职业）。 */
export interface GameEngineOptions {
  readonly seed?: number;
  readonly raceId?: string;
  readonly starterJobId?: string;
}

/** 离线快进参数：可覆盖默认 24h 上限，并提供分片进度回调供 UI 渲染进度条。 */
export interface FastForwardOptions {
  readonly maxOfflineMs?: number;
  readonly onProgress?: (fraction: number) => void;
}

/** 校验注入耗时为非负有限安全值，防止溢出或 NaN 污染时间步进。 */
function duration(ms: number): number {
  if (!Number.isFinite(ms) || ms > Number.MAX_SAFE_INTEGER - TICK_MS) throw new RangeError('Invalid duration');
  return Math.max(0, ms);
}

function cloneState(state: EngineState): EngineState {
  // EngineState 仅含纯 JSON 值（包括可序列化的 PRNG 状态），深拷贝用于对外隔离内部可变引用。
  return JSON.parse(JSON.stringify(state)) as EngineState;
}

/**
 * 无头确定性游戏模拟引擎（纯 ES2023，零平台/DOM 依赖）。
 * 宿主按固定步长调用 step() 或离线调用 fastForward()，所有状态修改均通过 dispatch() 执行。
 */
export class GameEngine {
  get contentVersion(): string { return this.registry.manifest.version; }

  private state: EngineState;
  private rng: DeterministicRng;
  private readonly modifiers = new ModifierPipeline();
  private previousSkills?: UiSnapshot['skills'];
  private cachedStats?: ReturnType<typeof combatStats>;
  private readonly combatPlayerStats = () => this.clampPlayerResources();
  private readonly combatPDefWithoutShield = () => this.computePDefWithoutShield();

  constructor(private readonly registry: GameDataRegistry, options: GameEngineOptions = {}) {
    const explicitJob = options.starterJobId === undefined ? undefined : registry.jobs.get(options.starterJobId);
    if (options.starterJobId !== undefined && !explicitJob) throw new Error(`Unknown starter job: ${options.starterJobId}`);
    const raceId = options.raceId ?? explicitJob?.raceId ?? registry.races.keys().next().value;
    const race = raceId === undefined ? undefined : registry.races.get(raceId);
    if (!race) throw new Error(`No character race found: ${raceId ?? '(none)'}`);
    const starter = explicitJob ?? registry.jobs.get(race.starterJobIds[0]);
    if (!starter || starter.tier !== 0 || starter.raceId !== race.id || !race.starterJobIds.includes(starter.id)) {
      throw new Error(`Invalid starter job for race ${race.id}`);
    }
    const slot = newClassSlot(starter.id, 0);
    autoLearnForSlot(slot, 0, registry);
    this.rng = new DeterministicRng(options.seed ?? 0);
    this.state = {
      rngState: this.rng.getState(), tick: 0, elapsedMs: 0, tickAccumulatorMs: 0, raceId: race.id, gold: 0,
      skills: Object.fromEntries(SkillIdSchema.options.map((id) => [id, 0])) as EngineState['skills'],
      classSlots: [slot], activeClassSlotIndex: 0, bank: {}, bankVersion: 0, equipment: {}, activeActivity: null,
      combat: {
        playerHp: 100, playerMp: 0, hpRegenAccumulatorMs: 0, mpRegenAccumulatorMs: 0,
        autoHpPotionId: null, autoHpThresholdPct: 0.5, autoMpPotionId: null, autoMpThresholdPct: 0.5,
        autoCleansePotionId: null, autoSoulshotId: null, autoSpiritshotId: null,
        playerCooldowns: {}, playerStatuses: [], respawnCooldowns: {}, encounter: null,
      },
      quests: { active: {}, completed: {} }, monstersDefeated: {},
    };
    const stats = this.playerStats();
    this.state.combat.playerHp = stats.maxHp;
    this.state.combat.playerMp = stats.maxMp;
  }

  /** 从序列化状态恢复引擎实例：校验结构与引用，再按最新静态表归一化进度、状态和 HP/MP。 */
  static fromState(state: EngineState, registry: GameDataRegistry): GameEngine {
    const validated = parseEngineState(state);
    checkRestoredReferences(validated, registry);
    const engine = new GameEngine(registry, { raceId: validated.raceId, starterJobId: validated.classSlots[0]!.jobHistory[0]! });
    engine.state = cloneState(validated);
    engine.rng = DeterministicRng.fromState(validated.rngState);
    // 按当前静态配置修正旧档的状态层数、周期余数和任务进度。
    const normalizeStatuses = (instances: ActiveStatusInstance[]) => {
      for (const status of instances) {
        const { maxStacks, tickIntervalMs } = registry.statuses.get(status.statusId)!;
        status.stacks = Math.min(status.stacks, maxStacks);
        status.tickAccumulatorMs = tickIntervalMs ? status.tickAccumulatorMs % tickIntervalMs : 0;
      }
    };
    normalizeStatuses(engine.state.combat.playerStatuses);
    if (engine.state.combat.encounter) normalizeStatuses(engine.state.combat.encounter.monsterStatuses);
    normalizeQuestProgress(engine.state, registry);
    engine.modifiers.markDirty();
    // 静态平衡性数值调整可能改变衍生血蓝上限，读档时钳制避免越界。
    engine.clampPlayerResources();
    const encounter = engine.state.combat.encounter;
    const activity = engine.state.activeActivity;
    if (encounter && activity?.kind === 'combat') {
      const { stats: { maxHp, maxMp } } = effectiveMonsterStats(registry.monsters.get(activity.monsterId)!, encounter, registry);
      encounter.monsterHp = Math.min(encounter.monsterHp, maxHp);
      encounter.monsterMp = Math.min(encounter.monsterMp, maxMp);
    }
    return engine;
  }

  /** 与 dispatch 共用同一份预检，查询不推进时钟、不消耗随机数。 */
  getActionAvailability(command: PreviewCommand): ActionAvailability {
    const plan = this.prepareAction(command);
    if (typeof plan === 'function') return { available: true };
    if (plan.missingConditions) {
      return { available: false, ...plan, missingConditions: plan.missingConditions.map(condition => ({ ...condition })) };
    }
    return { available: false, ...plan };
  }

  private prepareAction(command: PreviewCommand): ActionPlan {
    const { state, registry, modifiers } = this;
    switch (command.type) {
      case 'START_GATHERING': {
        const action = registry.gatheringActions.get(command.actionId);
        if (!action) return { reason: 'UNKNOWN_ACTION' };
        if (levelForXp(state.skills[action.skillId]) < action.requiredLevel) {
          return { reason: 'LEVEL_REQUIRED', requiredLevel: action.requiredLevel };
        }
        return () => {
          this.stashPendingRespawn();
          state.combat.encounter = null;
          state.activeActivity = { kind: 'gathering', actionId: action.id, progressMs: 0 };
        };
      }
      case 'START_CRAFTING': {
        const recipe = registry.craftingRecipes.get(command.recipeId);
        if (!recipe) return { reason: 'UNKNOWN_RECIPE' };
        if (levelForXp(state.skills[recipe.skillId]) < recipe.requiredLevel) {
          return { reason: 'LEVEL_REQUIRED', requiredLevel: recipe.requiredLevel };
        }
        const reason = craftingBlocker(state, recipe);
        if (reason) return { reason };
        return () => {
          this.stashPendingRespawn();
          state.combat.encounter = null;
          state.activeActivity = { kind: 'crafting', recipeId: recipe.id, progressMs: 0 };
        };
      }
      case 'EQUIP_ITEM': return prepareEquip(state, registry, modifiers, command);
      case 'UNEQUIP_SLOT': return prepareUnequip(state, registry, modifiers, command);
      case 'PROMOTE_JOB': return preparePromotion(state, registry, modifiers, command);
      case 'LEARN_SKILL': return prepareLearning(state, registry, modifiers, command);
      case 'BUY_ITEM': return preparePurchase(state, registry, command);
      case 'ACCEPT_QUEST': return prepareAcceptQuest(state, command.questId, registry);
      case 'TURN_IN_QUEST': return prepareTurnInQuest(state, command.questId, registry, modifiers);
      default: return { reason: 'UNKNOWN_COMMAND' };
    }
  }

  /** 唯一状态写入入口：校验并执行一条 GameCommand，返回是否成功及本次产生的结构化事件。 */
  dispatch(command: GameCommand): CommandResult {
    const state = this.state;
    const events: GameEvent[] = [];
    const emit: EmitEvent = (event) => { events.push(event); };
    let error: string | null = null;
    const fail = (code: string): CommandResult => ({ ok: false, code, events: [] });
    switch (command.type) {
      case 'START_COMBAT': {
        const monster = this.registry.monsters.get(command.monsterId);
        if (!monster) return fail('UNKNOWN_MONSTER');
        if (state.activeActivity?.kind === 'combat') {
          if (state.activeActivity.monsterId === monster.id) break;
          // 束缚不阻止原地攻击，只阻止在当前遭遇中切换目标。
          if (hasControl(state.combat.playerStatuses, 'root', this.registry)) return fail('ROOTED');
        }
        this.stashPendingRespawn();
        const pendingRespawn = state.combat.respawnCooldowns[monster.id] ?? 0;
        delete state.combat.respawnCooldowns[monster.id];
        state.activeActivity = { kind: 'combat', monsterId: monster.id };
        state.combat.encounter = pendingRespawn > 0
          ? { ...newEncounter(0, 0), respawnRemainingMs: pendingRespawn }
          : newEncounter(monster.stats.maxHp, monster.stats.maxMp);
        break;
      }
      case 'STOP_ACTION': {
        this.stashPendingRespawn();
        if (state.activeActivity) emit({ type: 'ACTION_STOPPED', reason: 'PLAYER_REQUEST' });
        state.activeActivity = null;
        state.combat.encounter = null;
        break;
      }
      case 'SET_AUTO_HP_POTION':
      case 'SET_AUTO_MP_POTION': {
        const hp = command.type === 'SET_AUTO_HP_POTION';
        if (!Number.isFinite(command.thresholdPct) || command.thresholdPct < 0 || command.thresholdPct > 1) return fail('INVALID_THRESHOLD');
        if (command.itemId !== null && !hasConsumableEffect(this.registry.items.get(command.itemId), hp ? 'healHp' : 'restoreMp')) return fail('INVALID_CONSUMABLE');
        if (hp) {
          state.combat.autoHpPotionId = command.itemId;
          state.combat.autoHpThresholdPct = command.thresholdPct;
        } else {
          state.combat.autoMpPotionId = command.itemId;
          state.combat.autoMpThresholdPct = command.thresholdPct;
        }
        break;
      }
      case 'SET_AUTO_CLEANSE_POTION': {
        if (command.itemId !== null && !hasConsumableEffect(this.registry.items.get(command.itemId), 'cleanseDebuffs')) return fail('INVALID_CONSUMABLE');
        state.combat.autoCleansePotionId = command.itemId;
        break;
      }
      case 'SET_AUTO_SHOTS': {
        if ((command.soulshotItemId !== null && this.registry.items.get(command.soulshotItemId)?.category !== 'soulshot')
          || (command.spiritshotItemId !== null && this.registry.items.get(command.spiritshotItemId)?.category !== 'spiritshot')) return fail('INVALID_SHOT');
        state.combat.autoSoulshotId = command.soulshotItemId;
        state.combat.autoSpiritshotId = command.spiritshotItemId;
        break;
      }
      case 'USE_CONSUMABLE': {
        const item = this.registry.items.get(command.itemId);
        const error = useConsumable(state, item, this.playerStats(), this.registry, this.modifiers, emit);
        if (error) return fail(error);
        this.clampPlayerResources();
        break;
      }
      case 'SET_SKILL_BAR': {
        const slot = activeClass(state);
        const { skillIds } = command;
        if (new Set(skillIds).size !== skillIds.length || skillIds.some((id) => !Object.hasOwn(slot.learnedSkills, id) || !isCastable(this.registry, id))) {
          return fail('INVALID_SKILL_BAR');
        }
        slot.skillBar = [...skillIds];
        break;
      }
      case 'TOGGLE_SKILL': {
        const slot = activeClass(state);
        const skill = this.registry.combatSkills.get(command.skillId);
        if (!skill || !Object.hasOwn(slot.learnedSkills, skill.id) || skill.kind === 'passive') return fail('INVALID_SKILL');
        if (skill.kind === 'toggle') {
          const error = setToggle(state, this.registry, this.modifiers, skill.id, command.enabled, emit);
          if (error) return fail(error);
          this.clampPlayerResources();
        } else if (command.enabled) slot.disabledSkills = slot.disabledSkills.filter((id) => id !== skill.id);
        else if (!slot.disabledSkills.includes(skill.id)) slot.disabledSkills.push(skill.id);
        break;
      }
      case 'SELL_ITEM': error = sellItem(state, this.registry, command, emit); break;
      case 'ADD_SUBCLASS': error = addSubclass(state, this.registry, command, emit); break;
      case 'SWITCH_CLASS_SLOT': error = switchClassSlot(state, this.registry, this.modifiers, command, emit); break;
      case 'CLAIM_CERTIFICATION': error = claimCertification(state, this.registry, this.modifiers, command, emit); break;
      case 'ABANDON_QUEST': error = abandonQuest(state, command.questId, emit); break;
      default: {
        const plan = this.prepareAction(command);
        if (typeof plan !== 'function') return fail(plan.reason);
        plan(emit);
      }
    }
    if (error) return fail(error);
    if (this.modifiers.needsRebuild) this.clampPlayerResources();
    return { ok: true, events };
  }

  /** 推进实时模拟时间 dtMs（保留小数余数至 tickAccumulatorMs），返回期间产生的事件列表。 */
  step(dtMs: number): GameEvent[] {
    const events: GameEvent[] = [];
    this.advance(duration(dtMs), (event) => { events.push(event); });
    return events;
  }

  /**
   * 离线快进：与 step() 复用同一套 stepOneTick 逻辑，确保同种子下在线与离线状态逐字段一致；
   * 超过 maxOfflineMs（默认 24h）自动截断，并在线聚合为轻量 OfflineSummary。
   */
  fastForward(durationMs: number, options: FastForwardOptions = {}): OfflineSummary {
    const requestedMs = duration(durationMs);
    const maxOfflineMs = duration(options.maxOfflineMs ?? MAX_OFFLINE_MS);
    const simulatedMs = Math.min(requestedMs, maxOfflineMs);
    const summary: OfflineSummary = {
      requestedMs, simulatedMs, ticks: 0, capped: requestedMs > maxOfflineMs,
      itemsGained: {}, itemsConsumed: {}, skillXpGained: {}, classXpGained: 0, classXpLost: 0, spGained: 0, goldGained: 0,
      monstersDefeated: {}, playerDefeated: false, stoppedReason: null,
    };
    summary.ticks = this.advance(simulatedMs, (event) => {
      switch (event.type) {
        case 'ITEM_ADDED': this.increment(summary.itemsGained, event.itemId, event.quantity); break;
        case 'ITEM_REMOVED': this.increment(summary.itemsConsumed, event.itemId, event.quantity); break;
        case 'SKILL_XP_GAINED': this.increment(summary.skillXpGained, event.skillId, event.amount); break;
        case 'CLASS_XP_GAINED': summary.classXpGained += event.amount; break;
        case 'CLASS_XP_LOST': summary.classXpLost += event.amount; break;
        case 'SP_CHANGED': if (event.amount > 0) summary.spGained += event.amount; break;
        case 'GOLD_CHANGED': summary.goldGained += event.amount; break;
        case 'MONSTER_DEFEATED': this.increment(summary.monstersDefeated, event.monsterId, 1); break;
        case 'PLAYER_DEFEATED': summary.playerDefeated = true; break;
        case 'ACTION_STOPPED': summary.stoppedReason = event.reason; break;
      }
    }, options.onProgress);
    return summary;
  }

  getUiSnapshot(): UiSnapshot {
    const ui = projectUi(this.state, this.registry, this.modifiers, this.playerStats(), this.previousSkills);
    this.previousSkills = ui.skills;
    return ui;
  }

  getInventorySnapshot(): InventorySnapshot { return projectInventory(this.state, this.registry); }
  getCharacterSnapshot(): CharacterSnapshot { return projectCharacter(this.state); }
  getQuestSnapshot(): QuestSnapshot { return projectQuests(this.state, this.registry); }

  /** 导出完整动态状态深拷贝（仅供序列化存档与测试断言使用，禁止 UI 直接读取）。 */
  exportState(): EngineState { return cloneState({ ...this.state, rngState: this.rng.getState() }); }

  private playerStats(): ReturnType<typeof combatStats> {
    if (!this.cachedStats || this.modifiers.needsRebuild) {
      this.refreshModifiers();
      this.cachedStats = combatStats(this.state, this.registry, this.modifiers);
    }
    return this.cachedStats;
  }

  private clampPlayerResources(): ReturnType<typeof combatStats> {
    const { combat } = this.state;
    const slot = activeClass(this.state);
    if (this.modifiers.needsRebuild && slot.activeToggles.length) {
      slot.activeToggles = slot.activeToggles.filter((id) => combat.playerStatuses.some((instance) =>
        instance.sourceSkillId === id && this.registry.statuses.get(instance.statusId)?.category === 'toggle'));
    }
    const stats = this.playerStats();
    combat.playerHp = Math.max(1, Math.min(combat.playerHp, stats.maxHp));
    combat.playerMp = Math.max(0, Math.min(combat.playerMp, stats.maxMp));
    return stats;
  }

  /** 切换活动或停止战斗时暂存尚未走完的怪物刷新倒计时，防止反复开关战斗跳过刷新等待。 */
  private stashPendingRespawn(): void {
    const activity = this.state.activeActivity;
    const encounter = this.state.combat.encounter;
    if (activity?.kind === 'combat' && encounter && encounter.respawnRemainingMs > 0) {
      this.state.combat.respawnCooldowns[activity.monsterId] = encounter.respawnRemainingMs;
    }
  }

  /** 固定来源顺序汇总修饰符，不能依赖存档或配置对象的键序；ignoreShield 复用同一管线并排除盾牌贡献。 */
  private collectModifierEntries(excludeShield = false) {
    const slot = activeClass(this.state);
    const raceMods = this.registry.races.get(this.state.raceId)!.racialModifiers;
    const jobMods = this.registry.jobs.get(slot.jobId)!.passiveModifiers;
    const skillMods = Object.keys(slot.learnedSkills).sort().flatMap((id) => {
      const skill = this.registry.combatSkills.get(id);
      return skill?.kind === 'passive' ? (skill.levels[slot.learnedSkills[id]! - 1]?.passiveModifiers ?? []) : [];
    });
    const equipmentMods = EquipmentSlotSchema.options.flatMap((eqSlot) => {
      if (excludeShield && eqSlot === 'shield') return [];
      const id = this.state.equipment[eqSlot];
      return id ? (this.registry.items.get(id)?.modifiers ?? []) : [];
    });
    const equipped = new Set(
      EquipmentSlotSchema.options.flatMap((eqSlot) => (excludeShield && eqSlot === 'shield') || !this.state.equipment[eqSlot]
        ? [] : [this.state.equipment[eqSlot]!]),
    );
    const setMods = [...this.registry.armorSets.keys()].sort().flatMap((id) => {
      const set = this.registry.armorSets.get(id)!;
      if (!set.requiredItemIds.every((itemId) => equipped.has(itemId))) return [];
      return !excludeShield && set.optionalShieldId && this.state.equipment.shield === set.optionalShieldId
        ? [...set.setModifiers, ...(set.shieldModifiers ?? [])] : set.setModifiers;
    });
    const counts = certificationCounts(this.state);
    const certMods = [...counts.keys()].sort().flatMap((id) => Array.from({ length: counts.get(id)! },
      () => this.registry.subclassCertifications.get(id)!.modifiersPerLevel).flat());
    const statusMods = collectStatusModifiers(this.state.combat.playerStatuses, this.registry);
    return [...raceMods, ...jobMods, ...skillMods, ...equipmentMods, ...setMods, ...certMods, ...statusMods];
  }

  private refreshModifiers(): void {
    if (!this.modifiers.needsRebuild) return;
    this.modifiers.rebuild(this.collectModifierEntries(false), buildModifierContext(this.state, this.registry));
  }

  /** 通过同一 ModifierPipeline 精确评估无盾时的物理防御（用于 ignoreShield 攻击）。 */
  private computePDefWithoutShield(): number {
    const pipeline = new ModifierPipeline();
    const baseContext = buildModifierContext(this.state, this.registry);
    pipeline.rebuild(this.collectModifierEntries(true), { ...baseContext, shieldEquipped: false });
    return combatStats(this.state, this.registry, pipeline).pDef;
  }

  private increment<Key extends string>(target: Partial<Record<Key, number>>, key: Key, amount: number): void {
    target[key] = (target[key] ?? 0) + amount;
  }

  /** 按微秒累加余数，再以固定 TICK_MS 步进，存档继续使用毫秒。 */
  private advance(ms: number, emit: EmitEvent, onProgress?: (fraction: number) => void): number {
    // 大跨度时长先拆出整 Tick，避免缩放后的总时长超过安全整数范围。
    const partialMs = ms % TICK_MS;
    const wholeTicks = (ms - partialMs) / TICK_MS;
    const units = Math.round(partialMs * TIME_SCALE) + Math.round(this.state.tickAccumulatorMs * TIME_SCALE);
    const ticks = wholeTicks + Math.floor(units / TICK_UNITS);
    if (!Number.isSafeInteger(this.state.elapsedMs + ticks * TICK_MS)) throw new RangeError('Elapsed time overflow');
    this.state.tickAccumulatorMs = (units % TICK_UNITS) / TIME_SCALE;
    for (let tick = 1; tick <= ticks; tick++) {
      this.stepOneTick(emit);
      if (onProgress && tick % 5000 === 0 && tick < ticks) onProgress(tick / ticks);
    }
    onProgress?.(1);
    return ticks;
  }

  /** 执行单个 100ms 模拟 Tick：推进时间与冷却，再驱动当前主线活动。 */
  private stepOneTick(emit: EmitEvent): void {
    const state = this.state;
    state.tick++;
    state.elapsedMs += TICK_MS;
    tickCooldowns(state.combat.playerCooldowns);
    tickCooldowns(state.combat.respawnCooldowns);
    const activity = state.activeActivity;
    if (state.combat.playerStatuses.length) {
      const result = tickTargetStatuses(state, 'player', this.playerStats(), this.registry, this.modifiers, emit);
      if (result.died && activity?.kind === 'combat') {
        handlePlayerDefeated(state, activity.monsterId, this.registry, this.modifiers, this.combatPlayerStats, emit);
        return;
      }
      if (result.modifiersChanged) { this.modifiers.markDirty(); this.clampPlayerResources(); }
    }
    tickRegen(state, this.playerStats());
    switch (activity?.kind) {
      case 'gathering': tickGathering(state, activity, this.registry.gatheringActions.get(activity.actionId)!, this.registry, this.modifiers, this.rng, emit); break;
      case 'crafting': tickCrafting(state, activity, this.registry.craftingRecipes.get(activity.recipeId)!, this.registry, this.modifiers, emit); break;
      case 'combat': tickCombat(state, this.registry.monsters.get(activity.monsterId)!, this.registry, this.modifiers, this.combatPlayerStats, this.combatPDefWithoutShield, this.rng, emit); break;
    }
  }
}
