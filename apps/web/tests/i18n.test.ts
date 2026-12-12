import { expect, test } from 'bun:test';
import { getCoreGameData } from '../src/data/game-data';
import { getEntityName, getSkillName, initI18n } from '../src/i18n';
import i18next from 'i18next';

test('localizes full colon-delimited IDs and falls back to the input ID', async () => {
  const { locales } = getCoreGameData();
  await Promise.all([initI18n(), initI18n()]);
  for (const id of ['core:race:human', 'core:job:human_fighter']) {
    expect(getEntityName(id)).toBe(locales.entities[id]!.name);
    expect(i18next.t(`entity::${id}::desc`, { ns: 'game' })).toBe(locales.entities[id]!.desc);
  }
  expect(getSkillName('core:skill:mining')).toBe(locales.skills['core:skill:mining']!.name);
  expect(getEntityName('unknown:item:key')).toBe('unknown:item:key');
  expect(i18next.t('about.inventory')).not.toBe('about.inventory');
});
