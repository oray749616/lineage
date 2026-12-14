import { useState } from 'react';
import { Button, Tooltip } from '@heroui/react';
import { CaretRightIcon, MapPinIcon } from '@phosphor-icons/react';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { windowKeys } from '../store/windows';
import { activityTarget } from './ActivityProgress';
import { CharacterStatus } from './CharacterStatus';
import { QuestTracker } from './QuestTracker';

function Location() {
  const { t, entityName } = useGameLocale();
  const target = useGameStore(activityTarget);
  const { monsters, gatheringActions } = getCoreGameData().registry;
  const zone = target && (monsters.get(target)?.zoneId ?? gatheringActions.get(target)?.zoneId);
  // The starter meadow is the shell's backdrop until map travel is available.
  const island = 'core:zone:talking_island';
  return (
    <div
      role="group"
      aria-label={t('location')}
      className="scene-location absolute top-0 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-overlay/95 px-3 py-1 text-xs font-medium whitespace-nowrap shadow-surface min-[56rem]:top-1 min-[56rem]:px-4 min-[56rem]:py-2 min-[56rem]:text-sm"
    >
      <MapPinIcon aria-hidden weight="fill" className="text-success" />
      {entityName(zone || island)}
      {(!zone || zone === island) && <><CaretRightIcon aria-hidden className="text-muted" />{t('meadow')}</>}
    </div>
  );
}

function ActivityControls() {
  const { t, entityName } = useGameLocale();
  const kind = useGameStore(s => s.ui?.activeActivity?.kind);
  const target = useGameStore(activityTarget);
  const [pending, setPending] = useState(false);

  async function pause() {
    if (!kind || pending) return;
    setPending(true);
    try {
      await runCommand({ type: 'STOP_ACTION' });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <div role="status" className="min-w-0 grow">
        <button
          type="button"
          className="flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg text-xs font-medium focus-visible:outline-2 focus-visible:outline-focus sm:text-sm"
          title={target ? entityName(target) : t('autoPlay')}
          onClick={() => gameStoreActions.openWindow(kind ?? 'combat')}
        >
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${kind ? 'bg-success' : 'bg-muted'}`} />
          <span className="truncate">{kind ? t(`activity.${kind}`) : t('idle')}</span>
        </button>
      </div>
      <Tooltip delay={200}>
        <Button
          size="sm"
          variant="secondary"
          isDisabled={!kind || pending}
          onPress={pause}
          aria-describedby="pause-hint"
        >
          {t('pause')}
        </Button>
        <Tooltip.Content className="max-w-52">{t('pauseHint')}</Tooltip.Content>
      </Tooltip>
      <span id="pause-hint" className="sr-only">{t('pauseHint')}</span>
      <span title={t('returnTownPending')}>
        <Button size="sm" variant="tertiary" isDisabled aria-describedby="return-town-hint">
          {t('returnTown')}
        </Button>
        <span id="return-town-hint" className="sr-only">{t('returnTownPending')}</span>
      </span>
    </div>
  );
}

export function SceneHeader() {
  const { t } = useGameLocale();
  return (
    <header className="scene-header absolute inset-x-3 top-3 flex flex-col justify-between gap-2 pt-8 sm:flex-row md:inset-x-5 md:top-5 min-[56rem]:pt-0">
      <section className="scene-character relative min-w-0 flex-1 rounded-2xl border border-border bg-overlay px-3 py-2 shadow-overlay sm:py-3 md:max-w-(--side-width)">
        <CharacterStatus />
        <button
          type="button"
          id="launch-overview"
          aria-label={t('overview')}
          aria-keyshortcuts={windowKeys.overview}
          title={`${t('overview')} · ${windowKeys.overview}`}
          className="absolute inset-0 cursor-pointer rounded-2xl hover:bg-accent/5 focus-visible:outline-2 focus-visible:outline-focus"
          onClick={() => gameStoreActions.openWindow('overview')}
        />
      </section>
      <Location />
      <section
        aria-label={t('activity')}
        className="flex min-w-0 flex-1 flex-col justify-between gap-1 rounded-2xl border border-border bg-overlay px-3 py-2 shadow-overlay sm:gap-2 sm:py-3 md:max-w-(--side-width)"
      >
        <div className="scene-quest"><QuestTracker /></div>
        <ActivityControls />
      </section>
    </header>
  );
}
