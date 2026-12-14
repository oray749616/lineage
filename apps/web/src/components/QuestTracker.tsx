import { CaretRightIcon, ScrollIcon } from '@phosphor-icons/react';
import { currentObjective } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { SmoothProgressBar } from './SmoothProgressBar';

export function QuestTracker() {
  const { t, entityName, objectiveText } = useGameLocale();
  const quest = useGameStore(s => s.trackedQuestId ? s.quests?.active[s.trackedQuestId] : undefined);
  const objective = quest && currentObjective(quest.questId, quest.progress);
  const openQuests = () => gameStoreActions.openWindow('quests');

  if (!quest || !objective) {
    return (
      <button
        type="button"
        className="flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-lg text-xs focus-visible:outline-2 focus-visible:outline-focus"
        onClick={openQuests}
      >
        <ScrollIcon aria-hidden className="size-4 text-muted" />
        <span className="grow truncate text-left text-muted">{t('noQuests')}</span>
        <span className="text-accent">{t('viewQuests')}</span>
        <CaretRightIcon aria-hidden className="text-accent" />
      </button>
    );
  }

  const { goal, count } = objective;
  const name = entityName(quest.questId);
  const target = objectiveText(goal);
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded text-left text-sm focus-visible:outline-2 focus-visible:outline-focus"
        title={`${name} · ${target}`}
        onClick={openQuests}
      >
        <strong className="max-w-[42%] truncate text-warning-soft-foreground">{name}</strong>
        <span className="min-w-0 grow truncate text-xs">{target}</span>
        <span className="shrink-0 font-semibold">{count} / {goal.qty}</span>
      </button>
      <SmoothProgressBar
        key={goal.id}
        label={`${name} · ${target}`}
        value={count / goal.qty}
        size="sm"
        variant="amber"
      />
    </div>
  );
}
