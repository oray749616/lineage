import { useMemo } from 'react';
import { isCastable, type ClassSlotSnapshot, type PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip, Separator } from '@heroui/react';
import { ArrowDownIcon, ArrowUpIcon, XIcon, CheckCircleIcon, CircleIcon, RadioButtonIcon } from '@phosphor-icons/react';
import { ActionRow, PageHeading } from '../components/PageLayout';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { useGameStore } from '../store/game-store';

export function SkillsPage() {
  const { t, entityName, entityDesc } = useGameLocale();
  const slot = useGameStore((s) => s.character?.classSlots[s.character.activeClassSlotIndex]);
  const { registry } = getCoreGameData();
  const { jobs } = registry;
  const { history, nextJobs, rows, skills, commands } = useMemo(() => {
    const history = slot?.jobHistory.map((id) => jobs.get(id)!) ?? [];
    const nextJobs = [...jobs.values()].filter((job) => job.parentJobId === slot?.jobId);
    const rows = history.flatMap((job) => job.learnableSkills);
    const skills = [...new Set(rows.map((row) => row.skillId))];
    const commands: Record<string, PreviewCommand> = {};
    for (const job of nextJobs) commands[job.id] = { type: 'PROMOTE_JOB', targetJobId: job.id };
    for (const skillId of skills) commands[skillId] = { type: 'LEARN_SKILL', skillId };
    return { history, nextJobs, rows, skills, commands };
  }, [jobs, slot]);
  const previews = useActionPreviews(commands);
  if (!slot) return null;
  return (
    <section className="space-y-9">
      <PageHeading title={t('skillsFull')} description={entityName(slot.jobId)}>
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
                  <ActionButton
                    key={job.id}
                    preview={previews[job.id]}
                    variant="secondary"
                    onPress={() => void runCommand(commands[job.id]!)}
                  >
                    {entityName(job.id)}
                  </ActionButton>
                ))}
              </div>
            </li>
          )}
        </ol>
      </section>
      <Separator />
      <SkillOrder slot={slot} />
      <section>
        <h2 className="text-sm font-semibold">{t('skillList')}</h2>
        <ul className="divide-y divide-separator">
          {skills.map((id) => {
            const learned = slot.learnedSkills[id] ?? 0;
            const castable = learned > 0 && isCastable(registry, id);
            const toggle = learned > 0 && registry.combatSkills.get(id)?.kind === 'toggle';
            const enabled = toggle ? slot.activeToggles.includes(id) : !slot.disabledSkills.includes(id);
            const next = rows.find((row) => row.skillId === id && row.skillLevel === learned + 1);
            return (
              <ActionRow
                key={id}
                title={`${entityName(id)} · ${learned ? `Lv.${learned}` : t('unlearned')}`}
                description={entityDesc(id)}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {castable && enabled && !slot.skillBar.includes(id) && (
                    <Button size="sm" variant="secondary" onPress={() => setOrder([...slot.skillBar, id])}>
                      {t('queueSkill')}
                    </Button>
                  )}
                  {(castable || toggle) && (
                    <Button size="sm" variant="secondary" onPress={() => void runCommand({
                      type: 'TOGGLE_SKILL', skillId: id, enabled: !enabled,
                    })}>
                      {t(enabled ? 'disableSkill' : 'enableSkill')}
                    </Button>
                  )}
                  {next && (
                    <ActionButton
                      preview={previews[id]}
                      variant="secondary"
                      onPress={() => void runCommand(commands[id]!)}
                    >
                      {t('learn', { cost: next.spCost })}
                      {next.goldCost > 0 && ` · ${next.goldCost} ${t('gold')}`}
                    </ActionButton>
                  )}
                </div>
              </ActionRow>
            );
          })}
        </ul>
      </section>
    </section>
  );
}

function setOrder(skillIds: string[]) {
  void runCommand({ type: 'SET_SKILL_BAR', skillIds });
}

function SkillOrder({ slot }: { slot: ClassSlotSnapshot }) {
  const order = slot.skillBar;
  const { t, entityName } = useGameLocale();
  function move(index: number, step: number) {
    const next = [...order];
    next.splice(index, 1);
    next.splice(index + step, 0, order[index]!);
    setOrder(next);
  }
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('skillOrder')}</h2>
        {order.length > 0 && (
          <Button size="sm" variant="tertiary" onPress={() => setOrder([])}>{t('autoOrder')}</Button>
        )}
      </div>
      <p className="text-xs text-muted">{t(order.length ? 'priorityHint' : 'autoOrderHint')}</p>
      <ol className="divide-y divide-separator">
        {order.map((id, index) => {
          const name = entityName(id);
          return (
            <li key={id} className="flex items-center gap-2 py-1 text-sm">
              <span className="text-muted">{index + 1}</span>
              <span className="grow">{name}{slot.disabledSkills.includes(id) && (
                <span className="ml-2 text-xs text-muted">{t('disabledSkill')}</span>
              )}</span>
              <Button isIconOnly size="sm" variant="secondary" aria-label={t('moveUp', { name })}
                isDisabled={index === 0} onPress={() => move(index, -1)}>
                <ArrowUpIcon aria-hidden />
              </Button>
              <Button isIconOnly size="sm" variant="secondary" aria-label={t('moveDown', { name })}
                isDisabled={index === order.length - 1} onPress={() => move(index, 1)}>
                <ArrowDownIcon aria-hidden />
              </Button>
              <Button isIconOnly size="sm" variant="tertiary" aria-label={t('removeSkill', { name })}
                onPress={() => setOrder(order.filter(skill => skill !== id))}>
                <XIcon aria-hidden />
              </Button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
