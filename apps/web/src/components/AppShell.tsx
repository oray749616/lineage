import { useEffect } from 'react';
import { Tabs } from '@heroui/react';
import { CharacterPage } from '../pages/CharacterPage';
import { CombatPage } from '../pages/CombatPage';
import { InventoryPage } from '../pages/InventoryPage';
import { ProductionPage, QuestsPage, ShopPage } from '../pages/WorldPages';
import { OverviewPage } from '../pages/OverviewPage';
import { SettingsPage } from '../pages/SettingsPage';
import { gameStoreActions, useGameStore, type NavSectionId } from '../store/game-store';
import { BottomDock, sections } from './BottomDock';
import { TopDynamicIsland } from './TopDynamicIsland';

const pages = {
  overview: <OverviewPage />,
  combat: <CombatPage />,
  character: <CharacterPage />,
  inventory: <InventoryPage />,
  gathering: <ProductionPage kind="gathering" />,
  crafting: <ProductionPage kind="crafting" />,
  shop: <ShopPage />,
  quests: <QuestsPage />,
  settings: <SettingsPage />,
};

export function AppShell() {
  const active = useGameStore((s) => s.activeNav);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [active]);
  return (
    <>
      <TopDynamicIsland key={active} />
      <Tabs
        selectedKey={active}
        onSelectionChange={(key) => gameStoreActions.setActiveNav(key as NavSectionId)}
      >
        <BottomDock />
        <main className="mx-auto w-full max-w-5xl px-5 pt-24 pb-28 sm:px-8 sm:pt-28">
          {sections.map((id) => (
            <Tabs.Panel id={id} key={id}>
              {pages[id]}
            </Tabs.Panel>
          ))}
        </main>
      </Tabs>
    </>
  );
}
