import type { GameDataRegistry, SkillId } from '@lineage/game-data';
import type { ClassSlotState, EmitEvent, EngineState } from '../contracts';

/** 角色与生活技能统一等级上限。 */
export const MAX_LEVEL = 99;

/** 旧版经验曲线以四分之一点为最小奖励，v3 将其作为整数 1。 */
export const XP_PER_LEGACY_POINT = 4;

/** 发放生活技能经验并在跨级时派发 SKILL_LEVEL_UP 事件。 */
export function awardSkillXp(state: EngineState, skillId: SkillId, amount: number, emit: EmitEvent): void {
  const before = state.skills[skillId];
  const after = before + amount;
  if (!Number.isSafeInteger(after)) throw new RangeError('Skill XP overflow');
  state.skills[skillId] = after;
  emit({ type: 'SKILL_XP_GAINED', skillId, amount });
  const level = levelForXp(after);
  if (level > levelForXp(before)) emit({ type: 'SKILL_LEVEL_UP', skillId, level });
}

/** 发放当前职业槽位的角色经验并在跨级时派发 CLASS_LEVEL_UP 事件，返回是否升级。 */
export function awardClassXp(slot: ClassSlotState, slotIndex: number, amount: number, emit: EmitEvent): boolean {
  const before = slot.xp;
  const after = before + amount;
  if (!Number.isSafeInteger(after)) throw new RangeError('Class XP overflow');
  slot.xp = after;
  emit({ type: 'CLASS_XP_GAINED', slotIndex, jobId: slot.jobId, amount });
  const level = levelForXp(after);
  if (level > levelForXp(before)) {
    emit({ type: 'CLASS_LEVEL_UP', slotIndex, jobId: slot.jobId, level });
    return true;
  }
  return false;
}

/**
 * 扫描职业晋升链上所有已满足等级条件的 autoLearn 技能并逐级自动习得（绝不跳过未购买的前置手动等级）；
 * 返回是否新学到被动技能（供调用方标记 ModifierPipeline 脏缓存）。
 */
export function autoLearnForSlot(
  slot: ClassSlotState,
  slotIndex: number,
  registry: GameDataRegistry,
  emit?: EmitEvent,
): boolean {
  const level = levelForXp(slot.xp);
  let learnedPassive = false;
  let progressed = true;
  // 按前置等级逐级推进，防止配置中自动习得的高级技能跳过需付费学习的低级前置。
  while (progressed) {
    progressed = false;
    for (const jobId of slot.jobHistory) {
      const job = registry.jobs.get(jobId);
      if (!job) continue;
      for (const row of job.learnableSkills) {
        const current = slot.learnedSkills[row.skillId] ?? 0;
        if (!row.autoLearn || level < row.requiredLevel || current !== row.skillLevel - 1) continue;
        slot.learnedSkills[row.skillId] = row.skillLevel;
        emit?.({ type: 'SKILL_LEARNED', slotIndex, skillId: row.skillId, level: row.skillLevel });
        if (registry.combatSkills.get(row.skillId)?.kind === 'passive') learnedPassive = true;
        progressed = true;
      }
    }
  }
  return learnedPassive;
}
// 预计算 Lv 1..MAX_LEVEL 的累计经验阈值表（Lv 1 对应 0 XP）。
const thresholds = [0];
let points = 0;
for (let level = 1; level < MAX_LEVEL; level++) {
  points += Math.floor(level + 300 * 2 ** (level / 7));
  thresholds.push(Math.floor(points / 4) * XP_PER_LEGACY_POINT);
}

/** 返回达到指定等级所需的累计总经验值。 */
export function xpForLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw new RangeError('Invalid level');
  return thresholds[level - 1]!;
}

/** 通过二分查找将累计经验值换算为当前等级（1..MAX_LEVEL）。 */
export function levelForXp(xp: number): number {
  let low = 1;
  let high = MAX_LEVEL;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (xp >= xpForLevel(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}
