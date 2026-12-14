import { Button } from '@heroui/react';
import { MAX_LEVEL, xpForLevel } from '@lineage/engine';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { runCommand } from '../runtime/ui-actions';
import { useGameStore, useGameStoreShallow } from '../store/game-store';
import { SaveButton } from './SaveButton';
import { SmoothProgressBar } from './SmoothProgressBar';

export function useExperience() {
  const level = useGameStore((s) => s.ui?.characterLevel ?? 1);
  const xp = useGameStore((s) => s.ui?.classXp ?? 0);
  const floor = xpForLevel(level);
  return level === MAX_LEVEL ? 1 : (xp - floor) / (xpForLevel(level + 1) - floor);
}

function ExperienceMeter() {
  const { t } = useGameLocale();
  const progress = useExperience();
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

export function StatusDetails() {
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
