import { Tabs } from '@heroui/react';
import { useGameLocale } from '../i18n';
import { useGameStore } from '../store/game-store';

export const sections = [
  'overview',
  'combat',
  'character',
  'inventory',
  'gathering',
  'crafting',
  'shop',
  'quests',
  'settings',
] as const;

export function BottomDock() {
  const { t } = useGameLocale();
  const activity = useGameStore((s) => s.ui?.activeActivity?.kind);
  return (
    <nav
      aria-label={t('navLabel')}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center bg-linear-to-t from-background from-[62%] to-transparent px-3 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <Tabs.ListContainer className="pointer-events-auto max-w-full">
        <Tabs.List aria-label={t('navLabel')}>
          {sections.map((id) => (
            <Tabs.Tab key={id} id={id} className="shrink-0 w-auto whitespace-nowrap">
              {['character', 'gathering', 'settings'].includes(id) && <Tabs.Separator />}
              {t(id)}
              {id === activity && (
                <span aria-label={t('activity')} className="ms-1 size-1.5 rounded-full bg-success" />
              )}
              <Tabs.Indicator />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
    </nav>
  );
}
