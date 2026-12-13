import { Button, Tooltip } from '@heroui/react';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { PrimaryStatSchema } from '@lineage/game-data';
import { useGameLocale } from '../i18n';
import { gameStoreActions, useGameStore, useGameStoreShallow } from '../store/game-store';
import { SmoothProgressBar } from './SmoothProgressBar';
import { useExperience } from './StatusDetails';
import hero from '../assets/hero.svg';

export function CharacterStatus({ detailed = false }: { detailed?: boolean }) {
  const { t, entityName } = useGameLocale();
  const [name, job, level, hp, maxHp, mp, maxMp] = useGameStoreShallow(({ characterName, ui }) => [
    characterName, ui?.activeJobId, ui?.characterLevel, ui?.combat.playerHp, ui?.combat.playerMaxHp,
    ui?.combat.playerMp, ui?.combat.playerMaxMp,
  ] as const);
  const xp = useExperience();
  return (
    <div className="flex items-center gap-3">
      <img src={hero} alt="" className="size-10 rounded-xl bg-accent-soft sm:size-14" />
      <div className="min-w-0 grow">
        <div className="mb-1 flex items-baseline gap-2 text-xs">
          <strong className="truncate text-sm">{name}</strong>
          <span className="shrink-0">Lv.{level}</span>
          <span className="truncate text-muted">{job && entityName(job)}</span>
        </div>
        <div className={detailed ? '' : 'grid grid-cols-3 gap-2 sm:block'}>
          {([['hp', 'HP', maxHp ? (hp ?? 0) / maxHp : 0],
             ['mp', 'MP', maxMp ? (mp ?? 0) / maxMp : 0],
             ['xp', 'EXP', xp]] as const).map(([key, label, value]) => (
            <div key={key} className={detailed ? 'flex items-center gap-2 text-xs' : 'flex flex-wrap items-center justify-between text-xs sm:flex-nowrap sm:gap-2'}>
              <span className="w-6 text-left text-muted">{label}</span>
              <SmoothProgressBar className={detailed ? 'grow' : 'order-last w-full sm:order-none sm:w-auto sm:grow'} variant={key} label={t(key)} value={value} />
              <span className={detailed ? 'w-16 text-right' : 'w-8 text-right'}>
                {detailed && key !== 'xp'
                  ? `${Math.round((key === 'hp' ? hp : mp) ?? 0)} / ${key === 'hp' ? maxHp : maxMp}`
                  : `${Math.round(value * 100)}%`}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Attributes() {
  const { t } = useGameLocale();
  const stats = useGameStore((s) => s.ui?.primaryStats);
  const derived = useGameStore((s) => s.ui?.derivedStats);
  return (
    <div className="min-w-0">
      <h2 className="text-sm font-semibold">{t('derived')}</h2>
      <dl className="grid grid-cols-2 gap-x-4">
        {(['pAtk', 'mAtk', 'pDef', 'mDef', 'accuracy', 'evasion', 'pCritRate', 'mCritRate', 'atkSpd', 'castSpd'] as const).map((stat) => (
          <div key={stat} className="flex justify-between border-b border-separator py-1.5 text-sm">
            <dt className="text-muted">{t(stat)}</dt>
            <dd>{derived?.[stat].toLocaleString(undefined, {
              style: stat.endsWith('Rate') ? 'percent' : 'decimal', maximumFractionDigits: 1,
            })}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('primary')}</h2>
        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.openWindow('skills')}>
          {t('careerPath')} →
        </Button>
      </div>
      <dl className="grid grid-cols-3 gap-x-2">
        {PrimaryStatSchema.options.map((stat) => (
          <div key={stat} className="flex justify-between border-b border-separator py-2 text-sm">
            <dt className="flex items-center gap-1 text-muted">
              {t(stat)}
              <Tooltip delay={200}>
                <Tooltip.Trigger
                  aria-label={t('statInfo', { stat: t(`stat.${stat}`) })}
                  className="inline-flex cursor-default rounded-sm"
                >
                  <WarningCircleIcon aria-hidden size={14} />
                </Tooltip.Trigger>
                <Tooltip.Content showArrow className="max-w-64">
                  <Tooltip.Arrow />
                  {t(`stat.${stat}`)} · {t(`statEffect.${stat}`)}
                </Tooltip.Content>
              </Tooltip>
            </dt>
            <dd>{stats?.[stat] ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function CharacterInfo() {
  const sp = useGameStore(s => s.ui?.sp ?? 0);
  return (
    <div className="space-y-2">
      <CharacterStatus detailed />
      <div className="text-right text-sm">SP {sp.toLocaleString()}</div>
      <Attributes />
    </div>
  );
}
