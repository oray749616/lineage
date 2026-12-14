import { SkullIcon } from '@phosphor-icons/react';
import hero from '../assets/hero.svg';
import keltir from '../assets/keltir.svg';
import { useGameLocale } from '../i18n';
import { useGameStore, useGameStoreShallow } from '../store/game-store';
import { ActivityProgress, activityIcons, activityTarget } from './ActivityProgress';
import { SmoothProgressBar } from './SmoothProgressBar';

function SceneMeters({ enemy }: { enemy: boolean }) {
  const { t } = useGameLocale();
  const [hp, max, progress, cycle] = useGameStoreShallow(({ ui, attackBeats }) => {
    const combat = ui?.combat;
    const beat = enemy ? attackBeats.monster : attackBeats.player;
    return [
      enemy ? combat?.monsterHp : combat?.playerHp,
      enemy ? combat?.monsterMaxHp : combat?.playerMaxHp,
      beat?.fraction, beat?.cycleTick,
    ] as const;
  });
  return (
    <>
      <SmoothProgressBar label={t(enemy ? 'monsterHp' : 'hp')} value={max ? (hp ?? 0) / max : 0} variant={enemy ? 'hp' : 'xp'} />
      {progress !== undefined && (
        <SmoothProgressBar
          className="absolute inset-x-0 top-full mt-2"
          label={t(enemy ? 'enemyAttack' : 'playerAttack')}
          value={progress}
          cycleTick={cycle}
          variant={enemy ? 'amber' : 'primary'}
          size="sm"
        />
      )}
    </>
  );
}

export function MainScene() {
  const { t, entityName } = useGameLocale();
  const name = useGameStore(s => s.characterName);
  const kind = useGameStore(s => s.ui?.activeActivity?.kind);
  const target = useGameStore(activityTarget);
  const TargetIcon = kind && kind !== 'combat' ? activityIcons[kind] : SkullIcon;
  return (
    <section
      aria-label={t('scene')}
      className="absolute inset-0 flex items-center justify-center gap-6 bg-success-soft bg-[url(./assets/meadow.svg)] bg-cover bg-center max-sm:pt-32 md:max-lg:flex-col md:max-lg:*:max-w-20 lg:gap-12"
    >
      <div className="relative flex w-28 flex-col items-center gap-2">
        <div className="w-full rounded-xl bg-overlay/95 px-2.5 py-1.5 text-center shadow-surface">
          <div className="mb-1 truncate text-sm font-semibold">{name}</div>
          <SceneMeters enemy={false} />
        </div>
        <img src={hero} alt="" className="size-20" />
      </div>
      {target && (
        <div className="relative flex w-28 flex-col items-center gap-2">
          <div className="w-full rounded-xl bg-overlay/95 px-2.5 py-1.5 text-center shadow-surface">
            {kind === 'combat' ? (
              <>
                <div className="mb-1 truncate text-sm font-semibold">{entityName(target)}</div>
                <SceneMeters enemy />
              </>
            ) : <ActivityProgress compact />}
          </div>
          {target === 'core:monster:keltir'
            ? <img src={keltir} alt="" className="h-20" />
            : <TargetIcon aria-hidden weight="duotone" className={`size-20 ${kind === 'combat' ? 'text-danger' : 'text-accent'}`} />}
        </div>
      )}
    </section>
  );
}
