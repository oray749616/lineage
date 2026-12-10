import { expect, it } from 'bun:test';
import { loadCoreGameData } from '../packages/game-data/src';
import type { Job } from '../packages/game-data/src';
import { preservePublishedJobFields } from './preserve-published-job-fields';

const { registry } = loadCoreGameData();
const published = [...registry.jobs.values()];
const novice = registry.jobs.get('core:job:human_fighter')!;
const modifier = { stat: 'maxHp', op: 'flat', value: 2 } as const;
const withModifier: Job = { ...novice, passiveModifiers: [modifier] };

it('preserves published Step 3B learnable skills and passive modifiers by job ID', () => {
  const existing = published.map((job) => job.id === novice.id ? withModifier : job);
  const generated = published.map((job) => ({ ...job, learnableSkills: [], passiveModifiers: [] })).reverse();
  generated[0]!.canBeSubclass = true;

  const merged = preservePublishedJobFields(generated, existing);
  expect(merged.reduce((total, job) => total + job.learnableSkills.length, 0)).toBe(1437);
  expect(merged.find((job) => job.id === novice.id)).toMatchObject({ learnableSkills: novice.learnableSkills, passiveModifiers: [modifier] });
  expect(merged.map((job) => job.id)).toEqual(generated.map((job) => job.id));
  expect(merged[0]!.canBeSubclass).toBe(true);
  expect(generated.every((job) => job.learnableSkills.length === 0 && job.passiveModifiers.length === 0)).toBe(true);
});

it('rejects a Step 3A result that would remove a job with published skill or modifier data', () => {
  expect(() => preservePublishedJobFields([], [novice])).toThrow(novice.id);
  expect(() => preservePublishedJobFields([], [{ ...withModifier, learnableSkills: [] }])).toThrow(novice.id);
  expect(preservePublishedJobFields([], [{ ...novice, learnableSkills: [], passiveModifiers: [] }])).toEqual([]);
});
