import { useState } from 'react';
import { Button } from '@heroui/react';
import { MAX_LEVEL, xpForLevel } from '@lineage/engine';
import { CaretDownIcon, CoinsIcon, ShieldChevronIcon } from '@phosphor-icons/react';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { runCommand } from '../runtime/ui-actions';
import { useGameStore, useGameStoreShallow } from '../store/game-store';
import { ActivityProgress, activityIcons } from './ActivityProgress';
import { SaveButton } from './SaveButton';
import { SmoothProgressBar } from './SmoothProgressBar';

function ExperienceMeter() {
  const { t } = useGameLocale();
  const level = useGameStore((s) => s.ui?.characterLevel ?? 1);
  const xp = useGameStore((s) => s.ui?.classXp ?? 0);
  const floor = xpForLevel(level);
  const progress = level === MAX_LEVEL ? 1 : (xp - floor) / (xpForLevel(level + 1) - floor);
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-xs">
        <span>{t('xp')} XP</span>
        {Math.round(progress * 100)}%
      </div>
      <SmoothProgressBar label={t('xp')} value={progress} variant="xp" />
    </div>
  );
}

export function ResourceMeter({ kind }: { kind: 'hp' | 'mp' | 'monsterHp' }) {
  const { t } = useGameLocale();
  const [value, max] = useGameStoreShallow(({ ui }) => {
    const combat = ui?.combat;
    if (kind === 'monsterHp') return [combat?.monsterHp ?? 0, combat?.monsterMaxHp ?? 0] as const;
    if (kind === 'mp') return [combat?.playerMp ?? 0, combat?.playerMaxMp ?? 0] as const;
    return [combat?.playerHp ?? 0, combat?.playerMaxHp ?? 0] as const;
  });
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-xs">
        <span className="text-muted">{t(kind)}</span>
        {Math.round(value)} / {Math.round(max)}
      </div>
      <SmoothProgressBar
        label={t(kind)}
        value={max ? value / max : 0}
        variant={kind === 'mp' ? 'mp' : 'hp'}
      />
    </div>
  );
}

function SaveStatus() {
  const { t } = useGameLocale();
  const tick = useGameStore((s) => s.ui?.tick ?? 0);
  const sp = useGameStore((s) => s.ui?.sp ?? 0);
  const saved = useGameStore((s) => s.lastSavedAt);
  return (
    <span>
      SP {sp.toLocaleString()} · Tick {tick.toLocaleString()} ·{' '}
      {saved ? t('savedAt', { time: new Date(saved).toLocaleTimeString('zh-CN') }) : t('neverSaved')}
    </span>
  );
}

function ExpandedDetails({ close }: { close: () => void }) {
  const { t, entityName } = useGameLocale();
  const { monsters, gatheringActions, craftingRecipes } = getCoreGameData().registry;
  const monster = monsters.values().next().value;
  const node = gatheringActions.values().next().value;
  const recipe = craftingRecipes.values().next().value;
  return (
    <div className="mt-3.5 space-y-4 border-t border-separator pt-3.5">
      <div className="grid gap-4 sm:grid-cols-3">
        <ResourceMeter kind="hp" />
        <ResourceMeter kind="mp" />
        <ExperienceMeter />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-muted">{t('switchActivity')}</span>
        {monster && (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void runCommand({ type: 'START_COMBAT', monsterId: monster.id })}
          >
            {entityName(monster.id)}
          </Button>
        )}
        {node && (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void runCommand({ type: 'START_GATHERING', actionId: node.id })}
          >
            {entityName(node.id)}
          </Button>
        )}
        {recipe && (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void runCommand({ type: 'START_CRAFTING', recipeId: recipe.id })}
          >
            {entityName(recipe.id)}
          </Button>
        )}
        <Button size="sm" variant="tertiary" onPress={() => void runCommand({ type: 'STOP_ACTION' })}>
          {t('stop')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3 text-xs text-muted">
        <SaveStatus />
        <SaveButton />
      </div>
      {import.meta.env.DEV && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted">{t('simulate')}</span>
          {[15, 120, 1440, 1800].map((min) => (
            <Button
              key={min}
              size="sm"
              variant="outline"
              onPress={() => {
                close();
                void gameRuntime.simulateOffline(min * 60_000).catch(() => {});
              }}
            >
              +{min < 60 ? t('duration', { count: min }) : t('hours', { count: min / 60 })}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopDynamicIsland() {
  const { t, entityName } = useGameLocale();
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((value) => !value);
  const [name, job, level, gold, kind] = useGameStoreShallow(
    (s) =>
      [
        s.characterName,
        s.ui?.activeJobId,
        s.ui?.characterLevel,
        s.ui?.gold,
        s.ui?.activeActivity?.kind ?? 'idle',
      ] as const,
  );
  const ActivityIcon = activityIcons[kind];
  const toggleProps = { 'aria-expanded': open, 'aria-controls': 'island-details', onClick: toggle };
  return (
    <header className="pointer-events-none fixed inset-x-0 top-3 z-30 flex justify-center px-3">
      <div
        className="pointer-events-auto max-h-[85dvh] w-full max-w-3xl overflow-auto rounded-3xl bg-overlay px-4 py-3 text-overlay-foreground shadow-overlay"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            setOpen(false);
            document.getElementById('island-toggle')?.focus();
          }
        }}
      >
        <div className="flex items-center justify-between gap-3 sm:gap-4">
          <button type="button" {...toggleProps} className="flex min-w-0 items-center gap-2.5 text-left">
            <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
              <ShieldChevronIcon aria-hidden size={18} weight="duotone" />
              <span className="absolute right-0 bottom-0 size-2 rounded-full bg-success ring-2 ring-overlay" />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <strong className="truncate text-sm">{name}</strong>
                <span className="text-xs text-muted">Lv.{level}</span>
              </span>
              <span className="hidden truncate text-xs text-muted sm:block">{job && entityName(job)}</span>
            </span>
          </button>
          <span className="h-5 w-px bg-separator" />
          <button
            type="button"
            {...toggleProps}
            className="flex min-w-0 max-w-xs flex-1 items-center gap-2.5 rounded-full bg-surface-secondary px-3 py-1.5 text-left"
          >
            <ActivityIcon aria-hidden size={18} className="shrink-0 text-accent" />
            <ActivityProgress compact />
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden items-center gap-1.5 px-2 text-xs sm:flex">
              <CoinsIcon aria-hidden className="text-warning" />
              <span className="sr-only">{t('gold')}</span>
              {gold?.toLocaleString()}
            </span>
            <Button
              id="island-toggle"
              isIconOnly
              size="sm"
              variant="secondary"
              aria-label={t(open ? 'islandCollapse' : 'islandExpand')}
              aria-expanded={open}
              aria-controls="island-details"
              onPress={toggle}
            >
              <CaretDownIcon
                aria-hidden
                className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
              />
            </Button>
          </div>
        </div>
        <div
          id="island-details"
          inert={!open}
          aria-hidden={!open}
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
        >
          <div className="min-h-0 overflow-hidden">
            <ExpandedDetails close={() => setOpen(false)} />
          </div>
        </div>
      </div>
    </header>
  );
}
