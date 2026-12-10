import { expect, it } from 'bun:test';
import { deserializeSave, GameEngine, serializeSave, xpForLevel } from '@lineage/engine';
import { loadCoreGameData } from '@lineage/game-data';

const { registry } = loadCoreGameData();
const promotionPaths = [
  ['human', 'human_fighter', 'warrior', 'gladiator', 'duelist'],
  ['human', 'human_mystic', 'wizard', 'sorcerer', 'archmage'],
  ['elf', 'elven_fighter', 'elven_knight', 'swordsinger', 'sword_muse'],
  ['elf', 'elven_mystic', 'elven_wizard', 'elemental_summoner', 'elemental_master'],
  ['dark_elf', 'dark_elf_fighter', 'assassin', 'abyss_walker', 'ghost_hunter'],
  ['dark_elf', 'dark_elf_mystic', 'shillien_oracle', 'shillien_elder', 'shillien_saint'],
  ['dwarf', 'dwarven_fighter', 'artisan', 'warsmith', 'maestro'],
] as const;

// 核心包尚无经验来源，只注入等级对应的 XP，建角、晋升与认证均走真实引擎入口。
function atLevel(engine: GameEngine, slotIndex: number, level: number): GameEngine {
  const state = engine.exportState();
  state.classSlots[slotIndex]!.xp = xpForLevel(level);
  return GameEngine.fromState(state, registry);
}

for (const [race, starter, first, second, third] of promotionPaths) {
  it(`creates and promotes the core ${starter} through all tiers`, () => {
    const raceId = `core:race:${race}`;
    const starterJobId = `core:job:${starter}`;
    let engine = new GameEngine(registry, { raceId, starterJobId });
    const { primaryStats } = engine.getUiSnapshot();
    expect(engine.getUiSnapshot()).toMatchObject({ raceId, activeJobId: starterJobId, characterLevel: 1 });

    const history = [starterJobId];
    for (const [level, target] of [[20, first], [40, second], [76, third]] as const) {
      const targetJobId = `core:job:${target}`;
      const promotion = { type: 'PROMOTE_JOB', targetJobId } as const;
      engine = atLevel(engine, 0, level - 1);
      expect(engine.dispatch(promotion)).toMatchObject({ ok: false, code: 'JOB_LOCKED' });
      engine = atLevel(engine, 0, level);
      expect(engine.dispatch(promotion).ok).toBe(true);
      history.push(targetJobId);
      expect(engine.getUiSnapshot()).toMatchObject({ activeJobId: targetJobId, characterLevel: level, primaryStats });
      expect(engine.exportState().classSlots[0]!.jobHistory).toEqual(history);
    }
  });
}

it('adds a cross-race core subclass at 75 and persists both basic ranks and a master certification', () => {
  const raceId = 'core:race:human';
  const starterJobId = 'core:job:human_fighter';
  let engine = new GameEngine(registry, { raceId, starterJobId });
  const add = { type: 'ADD_SUBCLASS', starterJobId: 'core:job:elven_fighter' } as const;
  engine = atLevel(engine, 0, 74);
  expect(engine.dispatch(add)).toMatchObject({ ok: false, code: 'LEVEL_REQUIRED' });
  engine = atLevel(engine, 0, 75);
  expect(engine.dispatch(add).events).toContainEqual({ type: 'SUBCLASS_ADDED', slotIndex: 1, jobId: add.starterJobId });
  expect(engine.exportState().classSlots[1]).toMatchObject({ jobId: add.starterJobId, xp: xpForLevel(40) });

  const basePAtk = engine.getUiSnapshot().derivedStats.pAtk;
  const novice = 'core:cert:novice_attack';
  const master = 'core:cert:master_attack';
  for (const [tier, certificationId, bonus] of [[65, novice, 2], [70, novice, 4], [75, master, 9]] as const) {
    const claim = { type: 'CLAIM_CERTIFICATION', subclassSlotIndex: 1, tier, certificationId } as const;
    expect(engine.dispatch(claim)).toMatchObject({ ok: false, code: 'LEVEL_REQUIRED' });
    engine = atLevel(engine, 1, tier);
    expect(engine.dispatch(claim).events).toContainEqual({ type: 'CERTIFICATION_CLAIMED', subclassSlotIndex: 1, tier, certificationId });
    expect(engine.getUiSnapshot().derivedStats.pAtk).toBeCloseTo(basePAtk + bonus);
  }
  expect(engine.exportState().classSlots[1]!.claimedCertifications).toEqual({ 65: novice, 70: novice, 75: master });

  const save = serializeSave(engine, { revision: 1, updatedAt: 0, characterName: '测试', gameVersion: '0.2.0' });
  const restored = deserializeSave(JSON.parse(JSON.stringify(save)), registry);
  expect(restored.exportState()).toEqual(engine.exportState());
  expect(restored.getUiSnapshot()).toEqual(engine.getUiSnapshot());
});
