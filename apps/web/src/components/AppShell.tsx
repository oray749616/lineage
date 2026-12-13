import { useEffect, useLayoutEffect, useRef } from 'react';
import { CharacterInfo } from './CharacterStatus';
import { CharacterPage } from '../pages/CharacterPage';
import { ActivityWindow } from '../pages/CombatPage';
import { InventoryPage } from '../pages/InventoryPage';
import { ProductionPage, QuestsPage, ShopPage } from '../pages/WorldPages';
import { OverviewPage } from '../pages/OverviewPage';
import { SettingsPage } from '../pages/SettingsPage';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { shortcutFor, windowIds, type WindowId } from '../store/windows';
import { BottomDock } from './BottomDock';
import { GameWindow } from './GameWindow';
import { MainScene } from './MainScene';
import { SceneHeader } from './SceneHeader';

const pages = {
  overview: <OverviewPage />,
  combat: <ActivityWindow />,
  character: <CharacterInfo />,
  skills: <CharacterPage />,
  inventory: <InventoryPage />,
  gathering: <ProductionPage kind="gathering" />,
  crafting: <ProductionPage kind="crafting" />,
  shop: <ShopPage />,
  quests: <QuestsPage />,
  settings: <SettingsPage />,
};

function WindowLayer() {
  const stack = useGameStore(s => s.windows);
  const top = stack.at(-1);
  const last = useRef<WindowId>(undefined);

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
        return layer < 0 ? null : (
          <GameWindow key={id} id={id} layer={layer} active={id === top}>{pages[id]}</GameWindow>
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
      <SceneHeader />
      <WindowLayer />
      <BottomDock />
    </main>
  );
}
