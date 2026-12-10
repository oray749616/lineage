import manifestJson from '../packs/core/manifest.json';
import itemsJson from '../packs/core/items/items.json';
import zonesJson from '../packs/core/zones/zones.json';
import gatheringJson from '../packs/core/skills/gathering.json';
import craftingJson from '../packs/core/skills/crafting.json';
import combatSkillsJson from '../packs/core/skills/combat_skills.json';
import racesJson from '../packs/core/races/races.json';
import armorSetsJson from '../packs/core/armor-sets/armor_sets.json';
import statusesJson from '../packs/core/statuses/statuses.json';
import certificationsJson from '../packs/core/jobs/certifications.json';
import questsJson from '../packs/core/quests/quests.json';
import shopsJson from '../packs/core/shops/shops.json';
import monstersJson from '../packs/core/monsters/monsters.json';
import dropTablesJson from '../packs/core/drop-tables/drop_tables.json';
import jobsJson from '../packs/core/jobs/jobs.json';
import zhCN from '../packs/core/locales/zh-CN.json';
import { createGameDataRegistry } from './registry';

/** 加载内置正式数据包（packages/game-data/packs/core/）。 */
export function loadCoreGameData() {
  return createGameDataRegistry({
    manifest: manifestJson,
    items: itemsJson,
    zones: zonesJson,
    gatheringActions: gatheringJson,
    craftingRecipes: craftingJson,
    combatSkills: combatSkillsJson,
    races: racesJson,
    armorSets: armorSetsJson,
    statuses: statusesJson,
    subclassCertifications: certificationsJson,
    quests: questsJson,
    shops: shopsJson,
    monsters: monstersJson,
    dropTables: dropTablesJson,
    jobs: jobsJson,
    locales: zhCN,
  });
}
