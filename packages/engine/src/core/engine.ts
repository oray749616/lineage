import { EquipmentSlotSchema, GRADE_MIN_LEVEL, SkillIdSchema, isSlotCompatible } from '@lineage/game-data';
import type { EquipmentSlot, GameDataRegistry, Item, SkillId, UnlockCondition } from '@lineage/game-data';
import { MAX_OFFLINE_MS, MAX_SUBCLASS_SLOTS, SUBCLASS_START_LEVEL, SUBCLASS_UNLOCK_LEVEL, TICK_MS } from '../contracts';
import type { ActiveStatusInstance, CertificationTier, CharacterSnapshot, ClassSlotState, CommandResult, EmitEvent, EngineState, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, QuestSnapshot, UiSnapshot } from '../contracts';
import { buildModifierContext, ModifierPipeline } from '../modifiers/pipeline';
import { parseEngineState } from '../persistence/schema';
import { addItem, canAddItems, getItemQty, getOwnedItemQty, hasAllInputs, removeItem } from '../systems/bank';
import { combatStats, effectiveMonsterStats, getPlayerActionIntervalMs, handlePlayerDefeated, newEncounter, tickCombat, tickCooldowns, tickRegen, useConsumable } from '../systems/combat';
import { craftingInterval, tickCrafting } from '../systems/crafting';
import { gatheringInterval, tickGathering } from '../systems/gathering';
import { abandonQuest, acceptQuest, normalizeQuestProgress, syncCollectQuests, turnInQuest } from '../systems/quests';
import { applyStatus, canApplyStatus, collectStatusModifiers, hasControl, reconcileActiveToggles, removeStatusById, tickTargetStatuses } from '../systems/status';
import { DeterministicRng } from './prng';
import { autoLearnForSlot, levelForXp, xpForLevel } from './xp';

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

function newClassSlot(jobId: string, xp: number): ClassSlotState {
  return { jobId, jobHistory: [jobId], xp, sp: 0, learnedSkills: {}, skillBar: [], disabledSkills: [], activeToggles: [], claimedCertifications: {} };
}

function activeClass(state: EngineState): ClassSlotState {
  return state.classSlots[state.activeClassSlotIndex]!;
}

/** 返回装备实际占用的全部槽位（普通装备仅占主槽，双手武器/连体甲占 occupiesSlots）。 */
function occupiedSlots(item: Item, anchor: EquipmentSlot): readonly EquipmentSlot[] {
  return item.occupiesSlots ?? [anchor];
}

function hasConsumableEffect(item: Item | undefined, effect: 'healHp' | 'restoreMp' | 'cleanseDebuffs'): boolean {
  return item?.category === 'consumable' && Boolean(item.consumableEffect?.[effect]);
}

function isCastable(registry: GameDataRegistry, id: string): boolean {
  const kind = registry.combatSkills.get(id)?.kind;
  return kind === 'active' || kind === 'buff' || kind === 'song' || kind === 'dance';
}

function certificationCounts(state: EngineState): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 1; i < state.classSlots.length; i++) {
    for (const id of Object.values(state.classSlots[i]!.claimedCertifications)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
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
      requireRef(Boolean(ancestor && ancestor.raceId === job?.raceId && ancestor.tier === position
        && ancestor.parentJobId === expectedParent && (index === 0 || ancestor.canBeSubclass === true)), 'classSlots.jobHistory', id);
    });
    const rootId = slot.jobHistory[0]!;
    requireRef(Boolean(job && registry.races.get(job.raceId)?.starterJobIds.includes(rootId)), 'classSlots.jobHistory root', rootId);
    for (const [id, level] of Object.entries(slot.learnedSkills)) {
      const skill = registry.combatSkills.get(id);
      const available = slot.jobHistory.some((jobId) => registry.jobs.get(jobId)?.learnableSkills.some((entry) => entry.skillId === id && entry.skillLevel === level));
      requireRef(Boolean(skill && level <= skill.levels.length && available), 'classSlots.learnedSkills', id);
    }
    for (const field of ['skillBar', 'disabledSkills', 'activeToggles'] as const) {
      const preferences = slot[field];
      if (new Set(preferences).size !== preferences.length) throw new Error(`Duplicate classSlots.${field} in save`);
      for (const id of preferences) {
        const allowed = field === 'activeToggles' ? registry.combatSkills.get(id)?.kind === 'toggle' : isCastable(registry, id);
        requireRef(Object.hasOwn(slot.learnedSkills, id) && allowed, `classSlots.${field}`, id);
      }
    }
    for (const [tier, id] of Object.entries(slot.claimedCertifications)) {
      requireRef(index > 0 && registry.subclassCertifications.get(id)?.allowedSubclassLevels.includes(Number(tier) as CertificationTier) === true,
        'classSlots.claimedCertifications', id);
    }
  });
  for (const [id, count] of certificationCounts(state)) {
    requireRef(count <= registry.subclassCertifications.get(id)!.maxLevel, 'certification maxLevel', id);
  }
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
  if (autoHpPotionId) requireRef(hasConsumableEffect(registry.items.get(autoHpPotionId), 'healHp'), 'autoHpPotionId', autoHpPotionId);
  if (autoMpPotionId) requireRef(hasConsumableEffect(registry.items.get(autoMpPotionId), 'restoreMp'), 'autoMpPotionId', autoMpPotionId);
  if (autoCleansePotionId) requireRef(hasConsumableEffect(registry.items.get(autoCleansePotionId), 'cleanseDebuffs'), 'autoCleansePotionId', autoCleansePotionId);
  if (autoSoulshotId) requireRef(registry.items.get(autoSoulshotId)?.category === 'soulshot', 'autoSoulshotId', autoSoulshotId);
  if (autoSpiritshotId) requireRef(registry.items.get(autoSpiritshotId)?.category === 'spiritshot', 'autoSpiritshotId', autoSpiritshotId);
  const playerSource = (id: string) => registry.combatSkills.has(id) || registry.items.get(id)?.category === 'consumable';
  const statuses = (instances: readonly ActiveStatusInstance[], player: boolean) => {
    const groups = new Set<string>();
    for (const status of instances) {
      const definition = registry.statuses.get(status.statusId);
      requireRef(Boolean(definition), 'statusId', status.statusId);
      requireRef(!groups.has(definition!.stackGroup), 'duplicate status group', status.statusId);
      groups.add(definition!.stackGroup);
      requireRef(player ? playerSource(status.sourceSkillId) : registry.combatSkills.has(status.sourceSkillId), 'sourceSkillId', status.sourceSkillId);
    }
  };
  statuses(state.combat.playerStatuses, true);
  statuses(state.combat.encounter?.monsterStatuses ?? [], false);
  for (const [id, quest] of Object.entries(state.quests.active)) {
    const def = registry.quests.get(id);
    requireRef(Boolean(def && id === quest.questId && Object.keys(quest.progress).length === def.objectives.length
      && def.objectives.every((obj) => Object.hasOwn(quest.progress, obj.id))), 'quests.active', id);
  }
  for (const id of Object.keys(state.quests.completed)) requireRef(registry.quests.has(id), 'quests.completed', id);
  for (const id of Object.keys(state.combat.playerCooldowns)) requireRef(playerSource(id), 'playerCooldowns', id);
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
  get contentVersion(): string { return this.registry.manifest.version; }

  private state: EngineState;
  private rng: DeterministicRng;
  private readonly modifiers = new ModifierPipeline();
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
        if (state.gold < recipe.goldCost) return fail('INSUFFICIENT_GOLD');
        if (!Number.isSafeInteger(state.skills[recipe.skillId] + recipe.xpReward)
          || !canAddItems(state, [{ itemId: recipe.outputItemId, qty: recipe.outputQty }], recipe.inputs.length, recipe.inputs)) {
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
        syncCollectQuests(state, this.registry, emit);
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
        syncCollectQuests(state, this.registry, emit, item);
        this.modifiers.markDirty();
        this.clampPlayerResources();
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
      case 'SELL_ITEM': {
        const item = this.registry.items.get(command.itemId);
        if (!item) return fail('UNKNOWN_ITEM');
        if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return fail('INVALID_QUANTITY');
        const proceeds = item.sellPrice * command.quantity;
        if (!Number.isSafeInteger(state.gold + proceeds)) return fail('GOLD_OVERFLOW');
        if (getItemQty(state, item.id) < command.quantity) return fail('ITEM_NOT_OWNED');
        if (!Number.isSafeInteger(state.bankVersion + 1)) return fail('CAPACITY_LIMIT');
        removeItem(state, item.id, command.quantity, emit);
        syncCollectQuests(state, this.registry, emit, item.id);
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
        if (job.parentJobId !== slot.jobId || job.raceId !== currentJob.raceId || (state.activeClassSlotIndex > 0 && !job.canBeSubclass)
          || !job.unlockConditions.every((condition) => this.meets(condition))) {
          return fail('JOB_LOCKED');
        }
        const fromJobId = slot.jobId;
        slot.jobId = job.id;
        slot.jobHistory.push(job.id);
        emit({ type: 'JOB_PROMOTED', slotIndex: state.activeClassSlotIndex, fromJobId, toJobId: job.id });
        autoLearnForSlot(slot, state.activeClassSlotIndex, this.registry, emit);
        reconcileActiveToggles(state, this.registry, this.modifiers, emit);
        this.modifiers.markDirty();
        this.clampPlayerResources();
        break;
      }
      case 'ADD_SUBCLASS': {
        const job = this.registry.jobs.get(command.starterJobId);
        if (!job) return fail('UNKNOWN_JOB');
        if (levelForXp(state.classSlots[0]!.xp) < SUBCLASS_UNLOCK_LEVEL) return fail('LEVEL_REQUIRED');
        if (state.classSlots.length >= 1 + MAX_SUBCLASS_SLOTS) return fail('SUBCLASS_SLOT_LIMIT');
        if (job.tier !== 0 || !job.canBeSubclass || !this.registry.races.get(job.raceId)?.starterJobIds.includes(job.id)
          || !job.unlockConditions.every((condition) => this.meets(condition))) return fail('SUBCLASS_LOCKED');
        if (state.classSlots.some((slot) => slot.jobHistory[0] === job.id)) return fail('DUPLICATE_CLASS_LINE');
        const slot = newClassSlot(job.id, xpForLevel(SUBCLASS_START_LEVEL));
        const slotIndex = state.classSlots.push(slot) - 1;
        emit({ type: 'SUBCLASS_ADDED', slotIndex, jobId: job.id });
        autoLearnForSlot(slot, slotIndex, this.registry, emit);
        break;
      }
      case 'SWITCH_CLASS_SLOT': {
        const { slotIndex } = command;
        const slot = Number.isInteger(slotIndex) ? state.classSlots[slotIndex] : undefined;
        if (!slot) return fail('INVALID_CLASS_SLOT');
        if (slotIndex === state.activeClassSlotIndex) break;
        // 切换至更低等级职业槽时，原子卸下超出目标槽位品级门槛的装备，防止跨槽借用高阶装备。
        const targetLevel = levelForXp(slot.xp);
        const overGrade = EquipmentSlotSchema.options.flatMap((eqSlot) => {
          const itemId = state.equipment[eqSlot];
          const equipped = itemId === undefined ? undefined : this.registry.items.get(itemId);
          return equipped?.grade && targetLevel < GRADE_MIN_LEVEL[equipped.grade]
            ? [{ eqSlot, itemId: equipped.id, qty: 1 }] : [];
        });
        if (overGrade.length > 0 && !canAddItems(state, overGrade)) return fail('CAPACITY_LIMIT');
        for (const { eqSlot, itemId } of overGrade) {
          addItem(state, itemId, 1, emit);
          delete state.equipment[eqSlot];
        }
        if (overGrade.length > 0) syncCollectQuests(state, this.registry, emit);
        for (const { statusId } of [...state.combat.playerStatuses]) {
          if (this.registry.statuses.get(statusId)?.category === 'toggle') removeStatusById(state.combat.playerStatuses, 'player', statusId, emit);
        }
        state.activeClassSlotIndex = slotIndex;
        // 旧槽位保留开关偏好，新槽位在同组与持续耗蓝规则下重新激活。
        const remembered = slot.activeToggles;
        slot.activeToggles = [];
        for (const id of remembered) this.setToggle(id, true, emit);
        if (state.combat.encounter) state.combat.encounter.playerActionMs = 0;
        emit({ type: 'CLASS_SLOT_SWITCHED', slotIndex, jobId: slot.jobId });
        this.modifiers.markDirty();
        this.clampPlayerResources();
        break;
      }
      case 'LEARN_SKILL': {
        const skill = this.registry.combatSkills.get(command.skillId);
        if (!skill) return fail('UNKNOWN_SKILL');
        const slotIndex = state.activeClassSlotIndex;
        const slot = activeClass(state);
        const previous = slot.learnedSkills[skill.id] ?? 0;
        if (previous >= skill.levels.length) return fail('SKILL_MAX_LEVEL');
        const next = previous + 1;
        const rows = slot.jobHistory.flatMap((id) => this.registry.jobs.get(id)!.learnableSkills.filter(
          ({ skillId, skillLevel }) => skillId === skill.id && skillLevel === next));
        if (!rows.length) return fail('SKILL_NOT_LEARNABLE');
        const currentLevel = levelForXp(slot.xp);
        const row = rows.find((entry) => entry.requiredLevel <= currentLevel);
        if (!row) return fail('LEVEL_REQUIRED');
        if (slot.sp < row.spCost) return fail('INSUFFICIENT_SP');
        if (state.gold < row.goldCost) return fail('INSUFFICIENT_GOLD');
        if (row.spCost) { slot.sp -= row.spCost; emit({ type: 'SP_CHANGED', slotIndex, amount: -row.spCost }); }
        if (row.goldCost) { state.gold -= row.goldCost; emit({ type: 'GOLD_CHANGED', amount: -row.goldCost }); }
        slot.learnedSkills[skill.id] = next;
        emit({ type: 'SKILL_LEARNED', slotIndex, skillId: skill.id, level: next });
        const learnedPassive = autoLearnForSlot(slot, slotIndex, this.registry, emit);
        if (skill.kind === 'passive' || learnedPassive) this.modifiers.markDirty();
        reconcileActiveToggles(state, this.registry, this.modifiers, emit);
        this.clampPlayerResources();
        break;
      }
      case 'CLAIM_CERTIFICATION': {
        const { subclassSlotIndex, certificationId, tier } = command;
        const slot = Number.isInteger(subclassSlotIndex) && subclassSlotIndex > 0 ? state.classSlots[subclassSlotIndex] : undefined;
        if (!slot) return fail('INVALID_SUBCLASS_SLOT');
        const cert = this.registry.subclassCertifications.get(certificationId);
        if (!cert?.allowedSubclassLevels.includes(tier)) return fail('INVALID_CERTIFICATION');
        if (levelForXp(slot.xp) < tier) return fail('LEVEL_REQUIRED');
        if (Object.hasOwn(slot.claimedCertifications, tier)) return fail('CERTIFICATION_ALREADY_CLAIMED');
        if ((certificationCounts(state).get(cert.id) ?? 0) >= cert.maxLevel) return fail('CERTIFICATION_MAX_LEVEL');
        slot.claimedCertifications[tier] = cert.id;
        emit({ type: 'CERTIFICATION_CLAIMED', subclassSlotIndex, tier, certificationId });
        this.modifiers.markDirty();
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
          const error = this.setToggle(skill.id, command.enabled, emit);
          if (error) return fail(error);
          this.clampPlayerResources();
        } else if (command.enabled) slot.disabledSkills = slot.disabledSkills.filter((id) => id !== skill.id);
        else if (!slot.disabledSkills.includes(skill.id)) slot.disabledSkills.push(skill.id);
        break;
      }
      case 'BUY_ITEM': {
        const shop = this.registry.shops.get(command.shopId);
        if (!shop) return fail('UNKNOWN_SHOP');
        const listing = shop.listings.find(({ itemId }) => itemId === command.itemId);
        if (!listing) return fail('ITEM_NOT_FOR_SALE');
        if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return fail('INVALID_QUANTITY');
        if (!listing.unlockConditions.every((condition) => this.meets(condition))) return fail('ITEM_LOCKED');
        const cost = command.quantity * listing.buyPrice;
        const qty = command.quantity * listing.bundleQty;
        if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(qty)) return fail('CAPACITY_LIMIT');
        if (state.gold < cost) return fail('INSUFFICIENT_GOLD');
        if (!canAddItems(state, [{ itemId: listing.itemId, qty }])) return fail('CAPACITY_LIMIT');
        state.gold -= cost;
        emit({ type: 'GOLD_CHANGED', amount: -cost });
        addItem(state, listing.itemId, qty, emit);
        syncCollectQuests(state, this.registry, emit, listing.itemId);
        break;
      }
      case 'ACCEPT_QUEST':
      case 'ABANDON_QUEST':
      case 'TURN_IN_QUEST': {
        const { questId } = command;
        const error = command.type === 'ACCEPT_QUEST' ? acceptQuest(state, questId, this.registry, emit)
          : command.type === 'ABANDON_QUEST' ? abandonQuest(state, questId, emit)
            : turnInQuest(state, questId, this.registry, this.modifiers, emit);
        if (error) return fail(error);
        if (this.modifiers.needsRebuild) this.clampPlayerResources();
        break;
      }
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
    const monsterStats = monsterId !== null && encounter
      ? effectiveMonsterStats(this.registry.monsters.get(monsterId)!, encounter, this.registry).stats : undefined;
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
      characterLevel: levelForXp(slot.xp), classXp: slot.xp, sp: slot.sp, primaryStats: { ...primaryStats }, derivedStats,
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
        playerActionMs: encounter?.playerActionMs ?? 0,
        monsterActionMs: encounter?.monsterActionMs ?? 0, monsterActionIntervalMs: monsterStats?.attackIntervalMs ?? 0,
        playerActionIntervalMs: encounter ? getPlayerActionIntervalMs(state, this.registry, derivedStats, this.modifiers) : derivedStats.attackIntervalMs,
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

  /** 按需读取职业槽位与战斗配置，不增加高频 UI 快照的拷贝开销。 */
  getCharacterSnapshot(): CharacterSnapshot {
    const { raceId, activeClassSlotIndex, classSlots, combat } = this.state;
    const { autoHpPotionId, autoHpThresholdPct, autoMpPotionId, autoMpThresholdPct,
      autoCleansePotionId, autoSoulshotId, autoSpiritshotId } = combat;
    return Object.freeze({
      raceId, activeClassSlotIndex,
      classSlots: Object.freeze(classSlots.map((slot) => Object.freeze({
        jobId: slot.jobId, jobHistory: Object.freeze([...slot.jobHistory]),
        xp: slot.xp, level: levelForXp(slot.xp), sp: slot.sp,
        learnedSkills: Object.freeze({ ...slot.learnedSkills }),
        skillBar: Object.freeze([...slot.skillBar]),
        disabledSkills: Object.freeze([...slot.disabledSkills]),
        activeToggles: Object.freeze([...slot.activeToggles]),
        claimedCertifications: Object.freeze({ ...slot.claimedCertifications }),
      }))),
      combatPreferences: Object.freeze({
        autoHpPotionId, autoHpThresholdPct, autoMpPotionId, autoMpThresholdPct,
        autoCleansePotionId, autoSoulshotId, autoSpiritshotId,
      }),
    });
  }

  /** 生成深度冻结的任务进度只读快照，供 UI 在读档或离线快进后渲染任务板。 */
  getQuestSnapshot(): QuestSnapshot {
    const active = Object.fromEntries(
      Object.entries(this.state.quests.active).map(([id, entry]) => [
        id,
        Object.freeze({ questId: entry.questId, progress: Object.freeze(this.registry.quests.get(id)!.objectives.map((obj) => entry.progress[obj.id]!)) }),
      ]),
    );
    return Object.freeze({
      active: Object.freeze(active),
      completed: Object.freeze({ ...this.state.quests.completed }),
    });
  }

  /** 导出完整动态状态深拷贝（仅供序列化存档与测试断言使用，禁止 UI 直接读取）。 */
  exportState(): EngineState { return cloneState({ ...this.state, rngState: this.rng.getState() }); }

  /** 开关状态与当前槽位同步；同组覆盖时由属性刷新清掉失效的开关。 */
  private setToggle(skillId: string, enabled: boolean, emit: EmitEvent): string | null {
    const slot = activeClass(this.state);
    const { playerStatuses, playerMp } = this.state.combat;
    const skill = this.registry.combatSkills.get(skillId)!;
    const statusId = skill.levels[slot.learnedSkills[skillId]! - 1]!.toggleStatusId!;
    const existing = playerStatuses.find((instance) => instance.sourceSkillId === skillId && instance.statusId === statusId);
    if (!enabled) {
      slot.activeToggles = slot.activeToggles.filter((id) => id !== skillId);
      // 兼容任何因等级切换残留的旧开关状态：按 sourceSkillId 彻底清除。
      for (const instance of [...playerStatuses]) {
        if (instance.sourceSkillId === skillId && this.registry.statuses.get(instance.statusId)?.category === 'toggle') {
          if (removeStatusById(playerStatuses, 'player', instance.statusId, emit)) this.modifiers.markDirty();
        }
      }
      return null;
    }
    if (existing) return null;
    if (playerMp === 0 && this.registry.statuses.get(statusId)!.mpDrainPerTick !== undefined) return 'INSUFFICIENT_MP';
    if (!canApplyStatus(playerStatuses, statusId, this.registry)) return 'STATUS_BLOCKED';
    applyStatus(playerStatuses, 'player', statusId, TICK_MS, skillId, this.registry, emit);
    if (!slot.activeToggles.includes(skillId)) slot.activeToggles.push(skillId);
    this.modifiers.markDirty();
    return null;
  }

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

  private meets(condition: UnlockCondition): boolean {
    switch (condition.type) {
      case 'SKILL_LEVEL': return levelForXp(this.state.skills[condition.skillId]) >= condition.minLevel;
      case 'JOB_LEVEL': return this.state.classSlots.some((slot) => slot.jobHistory.includes(condition.jobId) && levelForXp(slot.xp) >= condition.minLevel);
      case 'CHARACTER_LEVEL': return levelForXp(activeClass(this.state).xp) >= condition.minLevel;
      case 'ITEM_OWNED': return getOwnedItemQty(this.state, condition.itemId) >= condition.qty;
      case 'QUEST_COMPLETED': return (this.state.quests.completed[condition.questId] ?? 0) > 0;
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
