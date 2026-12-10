import type { Job } from '../packages/game-data/src';

/** Step 3A owns the job tree, but must not discard skills or modifiers published separately. */
export function preservePublishedJobFields(generatedJobs: readonly Job[], existingJobs: readonly Job[]): Job[] {
  const existingById = new Map(existingJobs.map((job) => [job.id, job]));
  if (existingById.size !== existingJobs.length) throw new Error('jobs.json 含有重复职业 ID');

  const merged = generatedJobs.map((job) => {
    const existing = existingById.get(job.id);
    if (!existing) return job;
    existingById.delete(job.id);
    return {
      ...job,
      unlockConditions: [...job.unlockConditions, ...existing.unlockConditions.filter((condition) =>
        condition.type !== 'CHARACTER_LEVEL' && !job.unlockConditions.some((base) => JSON.stringify(base) === JSON.stringify(condition)))],
      learnableSkills: existing.learnableSkills,
      passiveModifiers: existing.passiveModifiers.length ? existing.passiveModifiers : job.passiveModifiers,
    };
  });
  const removed = [...existingById.values()].filter((job) => job.learnableSkills.length || job.passiveModifiers.length
    || job.unlockConditions.some((condition) => condition.type !== 'CHARACTER_LEVEL'));
  if (removed.length) throw new Error(`拒绝删除已有技能、被动修饰符或解锁条件的职业：${removed.map((job) => job.id).join('、')}`);
  return merged;
}
