import { useMemo } from 'react';
import type { PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip } from '@heroui/react';
import { PageHeading } from '../components/PageLayout';
import { SmoothProgressBar } from '../components/SmoothProgressBar';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore } from '../store/game-store';

export function QuestsPage() {
  const { t, entityName, entityDesc, objectiveText } = useGameLocale();
  const trackedId = useGameStore(s => s.trackedQuestId);
  const quests = useGameStore((s) => s.quests);
  const { registry } = getCoreGameData();
  const commands = useMemo(() => Object.fromEntries([...registry.quests.keys()].map(questId => [
    questId,
    { type: quests?.active[questId] ? 'TURN_IN_QUEST' : 'ACCEPT_QUEST', questId } satisfies PreviewCommand,
  ])), [registry, quests]);
  const previews = useActionPreviews(commands);
  return (
    <section className="space-y-6">
      <PageHeading title={t('questsFull')} description={t('about.quests')} />
      <ul className="divide-y divide-separator border-y border-separator">
        {[...registry.quests.values()]
          .sort((a, b) => Number(!!quests?.active[b.id]) - Number(!!quests?.active[a.id]))
          .map((quest) => {
            const active = quests?.active[quest.id];
            const preview = previews[quest.id];
            return (
              <li key={quest.id} className="space-y-3 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-medium">{entityName(quest.id)}</h2>
                      {active && (trackedId === quest.id ? (
                        <Chip size="sm" color="accent" variant="soft">{t('trackingQuest')}</Chip>
                      ) : (
                        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.trackQuest(quest.id)}>
                          {t('trackQuest')}
                        </Button>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Lv.{quest.minLevel} · {entityDesc(quest.id)}
                    </p>
                  </div>
                  {preview && !preview.available && preview.reason === 'QUEST_ALREADY_COMPLETED' ? (
                    <span className="text-sm text-muted">{t('completed')}</span>
                  ) : (
                    <ActionButton
                      variant="secondary"
                      preview={preview}
                      onPress={() => void runCommand(commands[quest.id]!)}
                    >
                      {t(active ? 'turnIn' : 'acceptQuest')}
                    </ActionButton>
                  )}
                </div>
                {active &&
                  quest.objectives.map((goal, index) => {
                    const label = objectiveText(goal);
                    return (
                      <div key={goal.id} className="space-y-1.5">
                        <p className="flex justify-between text-xs text-muted">
                          {label}
                          <span>
                            {active.progress[index]} / {goal.qty}
                          </span>
                        </p>
                        <SmoothProgressBar
                          label={label}
                          value={(active.progress[index] ?? 0) / goal.qty}
                          size="sm"
                        />
                      </div>
                    );
                  })}
              </li>
            );
          })}
      </ul>
    </section>
  );
}
