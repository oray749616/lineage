import type { QuestObjective } from '@lineage/game-data';
import i18next from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { getCoreGameData } from '../data/game-data';
import { ui } from './ui.zh-CN';

let ready: Promise<unknown> | undefined;
export function initI18n() {
  if (ready) return ready;
  const { locales } = getCoreGameData();
  const game: Record<string, string> = {};
  for (const [group, entries] of [['entity', locales.entities], ['skill', locales.skills]] as const) {
    for (const [id, entry] of Object.entries(entries)) {
      game[`${group}::${id}::name`] = entry.name;
      game[`${group}::${id}::desc`] = entry.desc;
    }
  }
  return ready = i18next.use(initReactI18next).init({ lng: 'zh-CN', fallbackLng: 'zh-CN', defaultNS: 'ui', ns: ['ui', 'game'], nsSeparator: false, keySeparator: false, interpolation: { escapeValue: false }, resources: { 'zh-CN': { game, ui } } });
}
const lookup = (group: 'entity' | 'skill', id: string, field: 'name' | 'desc') => i18next.t(`${group}::${id}::${field}`, { ns: 'game', defaultValue: id });
export const getEntityName = (id: string) => lookup('entity', id, 'name');
export const getSkillName = (id: string) => lookup('skill', id, 'name');
export function useGameLocale() {
  const { t } = useTranslation('ui');
  function objectiveText(goal: QuestObjective) {
    const id = 'itemId' in goal ? goal.itemId : 'monsterId' in goal ? goal.monsterId : goal.actionId;
    return t(`objective.${goal.type}`, { target: getEntityName(id) });
  }
  return { t, objectiveText, entityName: getEntityName, skillName: getSkillName, entityDesc: (id: string) => lookup('entity', id, 'desc'), skillDesc: (id: string) => lookup('skill', id, 'desc') };
}
