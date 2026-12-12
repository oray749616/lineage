import { CampfireIcon, HammerIcon, SwordIcon, TreeIcon } from '@phosphor-icons/react';
import type { GameStoreState } from '../store/game-store';
import { useGameStore, useGameStoreShallow } from '../store/game-store';
import { useGameLocale } from '../i18n';
import { SmoothProgressBar } from './SmoothProgressBar';

export const activityIcons = {
  combat: SwordIcon,
  gathering: TreeIcon,
  crafting: HammerIcon,
  idle: CampfireIcon,
};

export function activityTarget(state: GameStoreState) {
  const activity = state.ui?.activeActivity;
  switch (activity?.kind) {
    case 'combat':
      return activity.monsterId;
    case 'gathering':
      return activity.actionId;
    case 'crafting':
      return activity.recipeId;
    default:
      return null;
  }
}

export function ActivityProgress({ compact = false }: { compact?: boolean }) {
  const { t, entityName } = useGameLocale();
  const target = useGameStore(activityTarget);
  const [fraction, interval, cycleTick] = useGameStoreShallow(({ ui, attackBeats }) => {
    if (ui?.activeActivity?.kind === 'combat') {
      return [attackBeats.player?.fraction ?? 0, ui.combat.playerActionIntervalMs, attackBeats.player?.cycleTick ?? null] as const;
    }
    const action = ui?.actionProgress;
    return [action ? action.progressMs / action.intervalMs : 0, action?.intervalMs ?? 0, undefined] as const;
  });
  const label = compact ? (target ? entityName(target) : t('islandIdleHint')) : t('activityProgress');
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="flex justify-between gap-2 text-xs">
        <span className="truncate">
          {label}
          {!compact && interval ? ` · ${interval / 1000}s` : ''}
        </span>
        <span className="text-muted">{Math.round(fraction * 100)}%</span>
      </div>
      <SmoothProgressBar
        key={target}
        label={t('activityProgress')}
        value={fraction}
        cycleTick={cycleTick}
        size={compact ? 'sm' : 'md'}
      />
    </div>
  );
}
