import { Button, Chip, Separator } from '@heroui/react';
import { CheckCircleIcon, CircleIcon, RadioButtonIcon } from '@phosphor-icons/react';
import { ActionRow, PageHeading } from '../components/PageLayout';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand } from '../runtime/ui-actions';
import { useGameStore } from '../store/game-store';

export function CharacterPage() {
  const { t, entityName, entityDesc } = useGameLocale();
  const slot = useGameStore((s) => s.character?.classSlots[s.character.activeClassSlotIndex]);
  const { jobs } = getCoreGameData().registry;
  if (!slot) return null;
  const history = slot.jobHistory.map((id) => jobs.get(id)!);
  const nextJobs = [...jobs.values()].filter((job) => job.parentJobId === slot.jobId);
  const rows = history.flatMap((job) => job.learnableSkills);
  const skills = [...new Set(rows.map((row) => row.skillId))];
  return (
    <section className="space-y-9">
      <PageHeading title={t('characterFull')} description={entityName(slot.jobId)}>
        <Chip size="sm" color="accent" variant="soft">
          SP {slot.sp.toLocaleString()}
        </Chip>
      </PageHeading>
      <section className="space-y-5">
        <h2 className="text-sm font-semibold">{t('careerPath')}</h2>
        <ol className="flex overflow-x-auto pb-2">
          {history.map((job) => (
            <li key={job.id} className="min-w-28 grow">
              <div className="flex items-center text-accent">
                {job.id === slot.jobId ? <RadioButtonIcon aria-hidden /> : <CheckCircleIcon aria-hidden />}
                <span className="h-px grow bg-separator" />
              </div>
              <p className="mt-2 text-xs text-muted">
                {t('jobTier', { tier: job.tier })} · {t(job.id === slot.jobId ? 'currentJob' : 'completed')}
              </p>
              <p className="text-sm font-semibold">{entityName(job.id)}</p>
            </li>
          ))}
          {nextJobs.length > 0 && (
            <li className="min-w-28 grow">
              <CircleIcon aria-hidden className="text-muted" />
              <p className="mt-2 text-xs text-muted">{t('nextJob')}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {nextJobs.map((job) => (
                  <Button
                    key={job.id}
                    size="sm"
                    variant="secondary"
                    onPress={() => void runCommand({ type: 'PROMOTE_JOB', targetJobId: job.id })}
                  >
                    {entityName(job.id)}
                  </Button>
                ))}
              </div>
            </li>
          )}
        </ol>
      </section>
      <Separator />
      <section>
        <h2 className="text-sm font-semibold">{t('skillList')}</h2>
        <ul className="divide-y divide-separator">
          {skills.map((id) => {
            const learned = slot.learnedSkills[id] ?? 0;
            const next = rows.find((row) => row.skillId === id && row.skillLevel === learned + 1);
            return (
              <ActionRow
                key={id}
                title={`${entityName(id)} · ${learned ? `Lv.${learned}` : t('unlearned')}`}
                description={entityDesc(id)}
              >
                {next && (
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={slot.level < next.requiredLevel || next.autoLearn}
                    onPress={() => void runCommand({ type: 'LEARN_SKILL', skillId: id })}
                  >
                    {slot.level < next.requiredLevel
                      ? t('requiresLevel', { level: next.requiredLevel })
                      : t('learn', { cost: next.spCost })}
                    {next.goldCost > 0 && ` · ${next.goldCost} ${t('gold')}`}
                  </Button>
                )}
              </ActionRow>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
