import type { Item, ModifierEntry } from '@lineage/game-data';

export function modifierValue({ stat, op, value }: ModifierEntry) {
  const percent = op === 'addPct' || (op === 'flat' && (stat.endsWith('Rate') || stat.endsWith('Resist')));
  const number = value.toLocaleString('zh-CN', {
    style: percent ? 'percent' : 'decimal',
    signDisplay: op === 'mult' ? 'auto' : 'exceptZero',
    maximumFractionDigits: 2,
  });
  return op === 'mult' ? '×' + number : number;
}

// Compare the two item cards only. Set bonuses and final stats belong to separate projections.
export function compareItems(candidate: Item, equipped: Item) {
  const before = equipped.modifiers ?? [];
  const after = candidate.modifiers ?? [];
  const rows = new Map<string, ModifierEntry>();
  for (const mod of [...after, ...before]) rows.set(mod.stat + '/' + mod.op, mod);
  return [...rows.values()].map(mod => {
    const same = (m: ModifierEntry) => m.stat === mod.stat && m.op === mod.op;
    const base = mod.op === 'mult' ? 1 : 0;
    const previous = before.find(same)?.value ?? base;
    const current = after.find(same)?.value ?? base;
    return {
      stat: mod.stat,
      previous: modifierValue({ ...mod, value: previous }),
      current: modifierValue({ ...mod, value: current }),
      delta: current - previous,
      difference: modifierValue({ ...mod, op: mod.op === 'mult' ? 'addPct' : mod.op, value: current - previous }),
    };
  });
}
