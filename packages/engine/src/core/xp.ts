import type { SkillId } from '@lineage/game-data';
import type { EmitEvent, EngineState } from '../contracts';

export const MAX_LEVEL = 99;

export function awardSkillXp(state: EngineState, skillId: SkillId, amount: number, emit: EmitEvent): void {
  const before = state.skills[skillId];
  const after = before + amount;
  if (!Number.isFinite(after)) throw new RangeError('Skill XP overflow');
  state.skills[skillId] = after;
  emit({ type: 'SKILL_XP_GAINED', skillId, amount });
  const level = levelForXp(after);
  if (level > levelForXp(before)) emit({ type: 'SKILL_LEVEL_UP', skillId, level });
}

export function awardJobXp(state: EngineState, jobId: string, amount: number, emit: EmitEvent): void {
  const before = state.jobs[jobId] ?? 0;
  const after = before + amount;
  if (!Number.isFinite(after)) throw new RangeError('Job XP overflow');
  state.jobs[jobId] = after;
  emit({ type: 'JOB_XP_GAINED', jobId, amount });
  const level = levelForXp(after);
  if (level > levelForXp(before)) emit({ type: 'JOB_LEVEL_UP', jobId, level });
}
const thresholds = [0];
let points = 0;
for (let level = 1; level < MAX_LEVEL; level++) {
  points += Math.floor(level + 300 * 2 ** (level / 7));
  thresholds.push(Math.floor(points / 4));
}

export function xpForLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw new RangeError('Invalid level');
  return thresholds[level - 1]!;
}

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
