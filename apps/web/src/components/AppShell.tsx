import { Activity, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CharacterInfo } from './CharacterStatus';
import { SkillsPage } from '../pages/SkillsPage';
import { ActivityWindow } from '../pages/CombatPage';
import { InventoryPage } from '../pages/InventoryPage';
import { QuestsPage } from '../pages/QuestsPage';
import { ProductionPage, ShopPage } from '../pages/WorldPages';
import { OverviewPage } from '../pages/OverviewPage';
import { SettingsPage } from '../pages/SettingsPage';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { shortcutFor, windowIds, type WindowId } from '../store/windows';
import { CombatLog } from './CombatLog';
import { BottomDock } from './BottomDock';
import { GameWindow } from './GameWindow';
import { MainScene } from './MainScene';
import { SceneHeader } from './SceneHeader';

const pages = {
  overview: <OverviewPage />,
  combat: <ActivityWindow />,
  character: <CharacterInfo />,
  skills: <SkillsPage />,
  inventory: <InventoryPage />,
  gathering: <ProductionPage kind="gathering" />,
  crafting: <ProductionPage kind="crafting" />,
  shop: <ShopPage />,
  quests: <QuestsPage />,
  settings: <SettingsPage />,
};

const narrowLayout = '(width < 48rem)';

function WindowLayer() {
  const stack = useGameStore(s => s.windows);
  const top = stack.at(-1);
  const last = useRef<WindowId>(undefined);
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowLayout).matches);

  useEffect(() => {
    const media = window.matchMedia(narrowLayout);
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    if (!top && last.current) {
      const trigger = document.getElementById(`launch-${last.current}`) ?? document.getElementById('launch-combat');
      trigger?.focus({ preventScroll: true });
    }
    last.current = top;
  }, [top]);

  // Keep DOM order stable so raising a window preserves focus, scroll and pointer capture.
  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 bottom-[max(5rem,env(safe-area-inset-bottom))] isolate md:inset-x-5 md:top-5 md:bottom-24">
      {windowIds.map(id => {
        const layer = stack.indexOf(id);
        if (layer < 0) return null;
        const active = id === top;
        // Hidden windows keep their local state but unsubscribe from Worker previews.
        return (
          <Activity key={id} mode={narrow && !active ? 'hidden' : 'visible'}>
            <GameWindow id={id} layer={layer} active={active}>{pages[id]}</GameWindow>
          </Activity>
        );
      })}
    </div>
  );
}

export function AppShell() {
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const action = shortcutFor(event);
      if (!action || document.querySelector('[aria-modal="true"], [role="alertdialog"], [role="dialog"]:not(.game-window)')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [role="textbox"], [role="combobox"]'))) return;
      if (action === 'close') {
        if (!gameStoreActions.read().windows.length) return;
        gameStoreActions.closeWindow();
      } else {
        gameStoreActions.openWindow(action);
      }
      event.preventDefault();
    }
    // React Aria tooltips consume Escape at document capture. They are not windows.
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, []);

  return (
    <main className="relative isolate h-dvh overflow-hidden [--side-width:clamp(20rem,29vw,25rem)]">
      <MainScene />
      <CombatLog />
      <SceneHeader />
      <WindowLayer />
      <BottomDock />
    </main>
  );
}
