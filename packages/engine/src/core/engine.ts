import { EquipmentSlotSchema, GRADE_MIN_LEVEL, SkillIdSchema, isSlotCompatible } from '@lineage/game-data';
import type { EquipmentSlot, GameDataRegistry, Item, SkillId, UnlockCondition } from '@lineage/game-data';
import { MAX_OFFLINE_MS, TICK_MS } from '../contracts';
import type { ActiveStatusInstance, ClassSlotState, CommandResult, EmitEvent, EngineState, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, UiSnapshot } from '../contracts';
import { ModifierPipeline } from '../modifiers/pipeline';
import { parseEngineState } from '../persistence/schema';
import { addItem, canAddItems, getItemQty, getOwnedItemQty, hasAllInputs, removeItem } from '../systems/bank';
import { combatStats, newEncounter, tickCombat, tickCooldowns, useConsumable } from '../systems/combat';
import { craftingInterval, tickCrafting } from '../systems/crafting';
import { gatheringInterval, tickGathering } from '../systems/gathering';
import { DeterministicRng } from './prng';
import { autoLearnForSlot, levelForXp } from './xp';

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

function activeClass(state: EngineState): ClassSlotState {
  return state.classSlots[state.activeClassSlotIndex]!;
}

/** 返回装备实际占用的全部槽位（普通装备仅占主槽，双手武器/连体甲占 occupiesSlots）。 */
function occupiedSlots(item: Item, anchor: EquipmentSlot): readonly EquipmentSlot[] {
  return item.occupiesSlots ?? [anchor];
}

function isHpPotion(item: Item | undefined): item is Item {
  return item?.category === 'consumable' && Boolean(item.consumableEffect?.healHp);
}

/**
 * 读档后的跨表外键与业务不变量校验：
 * 核对种族、主副职业晋升链、已学技能、12 槽装备占槽不重叠、自动补给、状态实例与任务引用。
 */
function checkRestoredReferences(state: EngineState, registry: GameDataRegistry): void {
  const requireRef = (exists: boolean, field: string, id: string) => {
    if (!exists) throw new Error(`Invalid save reference ${field}: ${id}`);
  };
  requireRef(registry.races.has(state.raceId), 'raceId', state.raceId);
  state.classSlots.forEach((slot, index) => {
    const job = registry.jobs.get(slot.jobId);
    requireRef(Boolean(job) && (index !== 0 || job?.raceId === state.raceId), 'classSlots.jobId', slot.jobId);
    slot.jobHistory.forEach((id, position) => {
      const ancestor = registry.jobs.get(id);
      const expectedParent = position === 0 ? null : slot.jobHistory[position - 1];
      requireRef(Boolean(ancestor) && ancestor?.raceId === job?.raceId && ancestor?.tier === position && ancestor?.parentJobId === expectedParent, 'classSlots.jobHistory', id);
    });
    const rootId = slot.jobHistory[0]!;
    requireRef(Boolean(job && registry.races.get(job.raceId)?.starterJobIds.includes(rootId)), 'classSlots.jobHistory root', rootId);
    for (const [id, level] of Object.entries(slot.learnedSkills)) {
      const skill = registry.combatSkills.get(id);
      const available = slot.jobHistory.some((jobId) => registry.jobs.get(jobId)?.learnableSkills.some((entry) => entry.skillId === id && entry.skillLevel === level));
      requireRef(Boolean(skill && level <= skill.levels.length && available), 'classSlots.learnedSkills', id);
    }
    for (const id of slot.skillBar) requireRef(Object.hasOwn(slot.learnedSkills, id) && registry.combatSkills.get(id)?.kind !== 'passive', 'classSlots.skillBar', id);
    for (const id of slot.disabledSkills) requireRef(Object.hasOwn(slot.learnedSkills, id), 'classSlots.disabledSkills', id);
    for (const id of slot.activeToggles) requireRef(Object.hasOwn(slot.learnedSkills, id) && registry.combatSkills.get(id)?.kind === 'toggle', 'classSlots.activeToggles', id);
    // Step 1 尚未实现技能栏优先级/禁用/开关运行逻辑，拒绝静默忽略已保存的偏好配置。
    if (slot.skillBar.length > 0 || slot.disabledSkills.length > 0 || slot.activeToggles.length > 0) {
      throw new Error('Unsupported non-empty skill preferences in save');
    }
    for (const [tier, id] of Object.entries(slot.claimedCertifications)) {
      requireRef(index > 0 && registry.subclassCertifications.get(id)?.requiredSubclassLevel === Number(tier), 'classSlots.claimedCertifications', id);
    }
  });
  for (const id of Object.keys(state.bank)) requireRef(registry.items.has(id), 'bank', id);
  const occupied = new Set<EquipmentSlot>();
  for (const slot of EquipmentSlotSchema.options) {
    const id = state.equipment[slot];
    if (id === undefined) continue;
    const item = registry.items.get(id);
    if (!item?.equipSlot || !isSlotCompatible(item.equipSlot, slot)) throw new Error(`Invalid save reference equipment: ${id}`);
    const slots = occupiedSlots(item, slot);
    requireRef(slots.includes(slot), 'equipment anchor', id);
    for (const reserved of slots) {
      requireRef(!occupied.has(reserved), 'overlapping equipment', id);
      occupied.add(reserved);
    }
  }
  const { autoHpPotionId, autoMpPotionId, autoCleansePotionId, autoSoulshotId, autoSpiritshotId } = state.combat;
  if (autoHpPotionId) requireRef(isHpPotion(registry.items.get(autoHpPotionId)), 'autoHpPotionId', autoHpPotionId);
  if (autoMpPotionId) requireRef(Boolean(registry.items.get(autoMpPotionId)?.consumableEffect?.restoreMp), 'autoMpPotionId', autoMpPotionId);
  if (autoCleansePotionId) requireRef(Boolean(registry.items.get(autoCleansePotionId)?.consumableEffect?.cleanseDebuffs), 'autoCleansePotionId', autoCleansePotionId);
  if (autoSoulshotId) requireRef(registry.items.get(autoSoulshotId)?.category === 'soulshot', 'autoSoulshotId', autoSoulshotId);
  if (autoSpiritshotId) requireRef(registry.items.get(autoSpiritshotId)?.category === 'spiritshot', 'autoSpiritshotId', autoSpiritshotId);
  const statuses = (instances: readonly ActiveStatusInstance[]) => {
    for (const status of instances) {
      const definition = registry.statuses.get(status.statusId);
      requireRef(Boolean(definition && status.stacks <= definition.maxStacks), 'statusId', status.statusId);
      requireRef(registry.combatSkills.has(status.sourceSkillId), 'sourceSkillId', status.sourceSkillId);
    }
  };
  statuses(state.combat.playerStatuses);
  statuses(state.combat.encounter?.monsterStatuses ?? []);
  for (const [id, quest] of Object.entries(state.quests.active)) {
    const def = registry.quests.get(id);
    requireRef(Boolean(def && id === quest.questId && quest.progress.length === def.objectives.length
      && quest.progress.every((count, i) => count <= def.objectives[i]!.qty)), 'quests.active', id);
  }
  for (const id of Object.keys(state.quests.completed)) requireRef(registry.quests.has(id), 'quests.completed', id);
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

/**
 * 无头确定性游戏模拟引擎（纯 ES2023，零平台/DOM 依赖）。
 * 宿主按固定步长调用 step() 或离线调用 fastForward()，所有状态修改均通过 dispatch() 执行。
 */
export class GameEngine {
  private state: EngineState;
  private rng: DeterministicRng;
  private readonly modifiers = new ModifierPipeline();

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
    const slot: ClassSlotState = {
      jobId: starter.id, jobHistory: [starter.id], xp: 0, sp: 0,
      learnedSkills: {}, skillBar: [], disabledSkills: [], activeToggles: [], claimedCertifications: {},
    };
    autoLearnForSlot(slot, 0, registry);
    this.rng = new DeterministicRng(options.seed ?? 0);
    this.state = {
      rngState: this.rng.getState(), tick: 0, elapsedMs: 0, tickAccumulatorMs: 0, raceId: race.id, gold: 0,
      skills: { 'core:skill:mining': 0, 'core:skill:smithing': 0, 'core:skill:herbalism': 0, 'core:skill:alchemy': 0 },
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

  /** 从序列化状态恢复引擎实例：先走共享 EngineStateSchema 与外键校验，再按最新静态表钳制 HP/MP 上限。 */
  static fromState(state: EngineState, registry: GameDataRegistry): GameEngine {
    const validated = parseEngineState(state);
    checkRestoredReferences(validated, registry);
    const engine = new GameEngine(registry, { raceId: validated.raceId, starterJobId: validated.classSlots[0]!.jobHistory[0]! });
    engine.state = cloneState(validated);
    engine.rng = DeterministicRng.fromState(validated.rngState);
    engine.modifiers.markDirty();
    // 静态平衡性数值调整可能改变衍生血蓝上限，读档时钳制避免越界。
    engine.clampPlayerResources();
    const encounter = engine.state.combat.encounter;
    const activity = engine.state.activeActivity;
    if (encounter && activity?.kind === 'combat') {
      const { maxHp, maxMp } = registry.monsters.get(activity.monsterId)!.stats;
      encounter.monsterHp = Math.min(encounter.monsterHp, maxHp);
      encounter.monsterMp = Math.min(encounter.monsterMp, maxMp);
    }
    return engine;
  }

  /** 唯一状态写入入口：校验并执行一条 GameCommand，返回是否成功及本次产生的结构化事件。 */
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
      case 'EQUIP_ITEM': {
        const item = this.registry.items.get(command.itemId);
        if (!item?.equipSlot || !isSlotCompatible(item.equipSlot, command.slot)) return fail('INVALID_EQUIPMENT');
        const slots = occupiedSlots(item, command.slot);
        if (!slots.includes(command.slot)) return fail('INVALID_EQUIPMENT');
        if (item.grade && levelForXp(activeClass(state).xp) < GRADE_MIN_LEVEL[item.grade]) return fail('LEVEL_REQUIRED');
        if (getItemQty(state, item.id) < 1) return fail('ITEM_NOT_OWNED');
        // 找出所有与新装备占槽冲突的已穿戴物品（如装备双手剑时同时顶下主手武器与副手盾牌），先整体校验背包容量再原子替换。
        const displaced = EquipmentSlotSchema.options.flatMap((slot) => {
          const itemId = state.equipment[slot];
          const equipped = itemId === undefined ? undefined : this.registry.items.get(itemId);
          return equipped && occupiedSlots(equipped, slot).some((reserved) => slots.includes(reserved))
            ? [{ slot, itemId: equipped.id, qty: 1 }] : [];
        });
        if (!canAddItems(state, displaced, 1, [{ itemId: item.id, qty: 1 }])) return fail('CAPACITY_LIMIT');
        removeItem(state, item.id, 1, emit);
        for (const { slot, itemId } of displaced) {
          addItem(state, itemId, 1, emit);
          delete state.equipment[slot];
        }
        state.equipment[command.slot] = item.id;
        this.modifiers.markDirty();
        this.clampPlayerResources();
        break;
      }
      case 'UNEQUIP_SLOT': {
        const item = state.equipment[command.slot];
        if (!item) return fail('SLOT_EMPTY');
        if (!canAddItems(state, [{ itemId: item, qty: 1 }])) return fail('CAPACITY_LIMIT');
        addItem(state, item, 1, emit);
        delete state.equipment[command.slot];
        this.modifiers.markDirty();
        this.clampPlayerResources();
        break;
      }
      case 'SET_AUTO_HP_POTION': {
        if (!Number.isFinite(command.thresholdPct) || command.thresholdPct < 0 || command.thresholdPct > 1) return fail('INVALID_THRESHOLD');
        if (command.itemId !== null && !isHpPotion(this.registry.items.get(command.itemId))) return fail('INVALID_CONSUMABLE');
        state.combat.autoHpPotionId = command.itemId;
        state.combat.autoHpThresholdPct = command.thresholdPct;
        break;
      }
      case 'USE_CONSUMABLE': {
        const item = this.registry.items.get(command.itemId);
        if (!isHpPotion(item)) return fail('INVALID_CONSUMABLE');
        const { maxHp } = this.playerStats();
        if (!useConsumable(state, item, maxHp, this.modifiers, emit)) return fail('CANNOT_USE_CONSUMABLE');
        break;
      }
      case 'SELL_ITEM': {
        const item = this.registry.items.get(command.itemId);
        if (!item) return fail('UNKNOWN_ITEM');
        if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return fail('INVALID_QUANTITY');
        const proceeds = item.sellPrice * command.quantity;
        if (!Number.isSafeInteger(state.gold + proceeds)) return fail('GOLD_OVERFLOW');
        if (getItemQty(state, item.id) < command.quantity) return fail('ITEM_NOT_OWNED');
        if (!Number.isSafeInteger(state.bankVersion + 1)) return fail('CAPACITY_LIMIT');
        removeItem(state, item.id, command.quantity, emit);
        if (proceeds > 0) {
          state.gold += proceeds;
          emit({ type: 'GOLD_CHANGED', amount: proceeds });
        }
        break;
      }
      case 'PROMOTE_JOB': {
        const job = this.registry.jobs.get(command.targetJobId);
        if (!job) return fail('UNKNOWN_JOB');
        const slot = activeClass(state);
        const currentJob = this.registry.jobs.get(slot.jobId)!;
        // 副职业允许跨种族，因此按当前职业槽位所属种族（而非角色主种族 state.raceId）校验晋升。
        if (job.parentJobId !== slot.jobId || job.raceId !== currentJob.raceId || !job.unlockConditions.every((condition) => this.meets(condition))) {
          return fail('JOB_LOCKED');
        }
        const fromJobId = slot.jobId;
        slot.jobId = job.id;
        slot.jobHistory.push(job.id);
        emit({ type: 'JOB_PROMOTED', slotIndex: state.activeClassSlotIndex, fromJobId, toJobId: job.id });
        autoLearnForSlot(slot, state.activeClassSlotIndex, this.registry, emit);
        this.modifiers.markDirty();
        this.clampPlayerResources();
        break;
      }
      // Step 2 预留命令：契约已定稿，未落地运行时前统一返回 NOT_IMPLEMENTED 且不修改状态。
      case 'SET_AUTO_MP_POTION':
      case 'SET_AUTO_CLEANSE_POTION':
      case 'SET_AUTO_SHOTS':
      case 'ADD_SUBCLASS':
      case 'SWITCH_CLASS_SLOT':
      case 'LEARN_SKILL':
      case 'CLAIM_CERTIFICATION':
      case 'SET_SKILL_BAR':
      case 'TOGGLE_SKILL':
      case 'BUY_ITEM':
      case 'ACCEPT_QUEST':
      case 'ABANDON_QUEST':
      case 'TURN_IN_QUEST': return fail('NOT_IMPLEMENTED');
      default: return fail('UNKNOWN_COMMAND');
    }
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

  /** 生成供 UI 渲染的只读状态快照。 */
  getUiSnapshot(): UiSnapshot {
    const state = this.state;
    const { primaryStats, ...derivedStats } = this.playerStats();
    const slot = activeClass(state);
    const activity = state.activeActivity;
    const encounter = state.combat.encounter;
    const monsterId = activity?.kind === 'combat' ? activity.monsterId : null;
    const monsterStats = monsterId === null ? undefined : this.registry.monsters.get(monsterId)?.stats;
    const skills = Object.fromEntries(SkillIdSchema.options.map((id: SkillId) => [id, { level: levelForXp(state.skills[id]), xp: state.skills[id] }])) as UiSnapshot['skills'];
    let actionProgress: UiSnapshot['actionProgress'] = null;
    if (activity?.kind === 'gathering') {
      actionProgress = { progressMs: activity.progressMs, intervalMs: gatheringInterval(this.registry.gatheringActions.get(activity.actionId)!, this.modifiers) };
    } else if (activity?.kind === 'crafting') {
      actionProgress = { progressMs: activity.progressMs, intervalMs: craftingInterval(this.registry.craftingRecipes.get(activity.recipeId)!, this.modifiers) };
    }
    return {
      tick: state.tick, raceId: state.raceId, gold: state.gold, bankVersion: state.bankVersion,
      activeClassSlotIndex: state.activeClassSlotIndex, activeJobId: slot.jobId,
      characterLevel: levelForXp(slot.xp), classXp: slot.xp, sp: slot.sp, primaryStats, derivedStats,
      skills, actionProgress, activeActivity: activity ? { ...activity } : null,
      activeQuestCount: Object.keys(state.quests.active).length,
      combat: {
        playerHp: state.combat.playerHp, playerMaxHp: derivedStats.maxHp,
        playerMp: state.combat.playerMp, playerMaxMp: derivedStats.maxMp,
        playerStatuses: state.combat.playerStatuses.map((status) => ({ ...status })),
        monsterId, monsterHp: encounter?.monsterHp ?? 0, monsterMaxHp: monsterStats?.maxHp ?? 0,
        monsterMp: encounter?.monsterMp ?? 0, monsterMaxMp: monsterStats?.maxMp ?? 0,
        monsterStatuses: encounter?.monsterStatuses.map((status) => ({ ...status })) ?? [],
        respawnRemainingMs: encounter?.respawnRemainingMs ?? 0,
        playerActionMs: encounter?.playerActionMs ?? 0, playerActionIntervalMs: derivedStats.attackIntervalMs,
      },
    };
  }

  /** 生成浅冻结的背包与装备栏只读快照（UI 按 bankVersion 变化按需拉取）。 */
  getInventorySnapshot(): InventorySnapshot {
    return Object.freeze({
      bankVersion: this.state.bankVersion,
      bank: Object.freeze({ ...this.state.bank }),
      equipment: Object.freeze({ ...this.state.equipment }),
    });
  }

  /** 导出完整动态状态深拷贝（仅供序列化存档与测试断言使用，禁止 UI 直接读取）。 */
  exportState(): EngineState { return cloneState({ ...this.state, rngState: this.rng.getState() }); }

  private playerStats() {
    this.refreshModifiers();
    return combatStats(this.state, this.registry, this.modifiers);
  }

  private clampPlayerResources(): void {
    const { maxHp, maxMp } = this.playerStats();
    this.state.combat.playerHp = Math.min(this.state.combat.playerHp, maxHp);
    this.state.combat.playerMp = Math.min(this.state.combat.playerMp, maxMp);
  }

  /** 切换活动或停止战斗时暂存尚未走完的怪物刷新倒计时，防止反复开关战斗跳过刷新等待。 */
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
      case 'JOB_LEVEL': return this.state.classSlots.some((slot) => slot.jobHistory.includes(condition.jobId) && levelForXp(slot.xp) >= condition.minLevel);
      case 'CHARACTER_LEVEL': return levelForXp(activeClass(this.state).xp) >= condition.minLevel;
      case 'ITEM_OWNED': return getOwnedItemQty(this.state, condition.itemId) >= condition.qty;
      case 'QUEST_COMPLETED': return (this.state.quests.completed[condition.questId] ?? 0) > 0;
    }
  }

  /**
   * 当修饰符缓存为脏时按固定确定性顺序重建属性管线：
   * 种族被动 → 当前职业被动 → 按 skillId 排序的已学被动技能 → 按 EquipmentSlotSchema.options 固定顺序遍历的装备修饰符。
   */
  private refreshModifiers(): void {
    if (!this.modifiers.needsRebuild) return;
    const slot = activeClass(this.state);
    const raceMods = this.registry.races.get(this.state.raceId)!.racialModifiers;
    const jobMods = this.registry.jobs.get(slot.jobId)!.passiveModifiers;
    const skillMods = Object.keys(slot.learnedSkills).sort().flatMap((id) => {
      const skill = this.registry.combatSkills.get(id);
      return skill?.kind === 'passive' ? (skill.levels[slot.learnedSkills[id]! - 1]?.passiveModifiers ?? []) : [];
    });
    const equipmentMods = EquipmentSlotSchema.options.flatMap((slot) => {
      const id = this.state.equipment[slot];
      return id ? (this.registry.items.get(id)?.modifiers ?? []) : [];
    });
    this.modifiers.rebuild([...raceMods, ...jobMods, ...skillMods, ...equipmentMods]);
  }

  private increment<Key extends string>(target: Partial<Record<Key, number>>, key: Key, amount: number): void {
    target[key] = (target[key] ?? 0) + amount;
  }

  /** 累加注入时长并按固定 TICK_MS 步进，严格保留小数余数 tickAccumulatorMs ∈ [0, TICK_MS)。 */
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

  /** 执行单个 100ms 模拟 Tick：推进时间与冷却，再驱动当前主线活动。 */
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
