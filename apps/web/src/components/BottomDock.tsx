import { Button, Tooltip } from '@heroui/react';
import {
  BackpackIcon, GearIcon, LightningIcon, MapTrifoldIcon, PlayCircleIcon, ScrollIcon, UserIcon,
} from '@phosphor-icons/react';
import { useGameLocale } from '../i18n';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { windowKeys } from '../store/windows';

const dock = [
  ['character', UserIcon],
  ['inventory', BackpackIcon],
  ['skills', LightningIcon],
  ['quests', ScrollIcon],
  ['map', MapTrifoldIcon],
  ['combat', PlayCircleIcon],
  ['settings', GearIcon],
] as const;

export function BottomDock() {
  const { t } = useGameLocale();
  const windows = useGameStore(s => s.windows);
  return (
    <nav
      aria-label={t('navLabel')}
      className="absolute right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] flex max-w-[calc(100%-1.5rem)] gap-1 rounded-2xl border border-border bg-overlay p-1.5 shadow-overlay md:right-5 md:bottom-5 lg:gap-1.5 lg:p-2"
    >
      {dock.map(([id, Icon]) => {
        const label = t(id === 'combat' ? 'autoPlay' : id);
        const open = id !== 'map' && windows.includes(id);
        return (
          <Tooltip key={id} delay={200}>
            <Button
              isIconOnly
              id={`launch-${id}`}
              isDisabled={id === 'map'}
              aria-label={label}
              aria-describedby={id === 'map' ? 'map-hint' : undefined}
              aria-keyshortcuts={id !== 'map' ? windowKeys[id] : undefined}
              aria-expanded={open}
              aria-controls={open ? `window-${id}` : undefined}
              variant={open ? 'primary' : 'tertiary'}
              className="size-10 min-w-0 shrink rounded-xl data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus lg:size-12"
              onPress={() => { if (id !== 'map') gameStoreActions.openWindow(id); }}
            >
              <Icon aria-hidden className="size-5 md:size-6" weight={open ? 'fill' : 'duotone'} />
            </Button>
            <Tooltip.Content>
              {id === 'map' ? t('mapPending') : `${label} · ${windowKeys[id]}`}
            </Tooltip.Content>
          </Tooltip>
        );
      })}
      <span id="map-hint" className="sr-only">{t('mapPending')}</span>
    </nav>
  );
}
