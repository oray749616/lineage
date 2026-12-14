export const windowKeys = {
  character: 'C',
  inventory: 'I',
  skills: 'K',
  quests: 'Q',
  combat: 'A',
  settings: 'P',
  overview: 'O',
  gathering: 'G',
  crafting: 'F',
  shop: 'S',
} as const;

export type WindowId = keyof typeof windowKeys;
export const windowIds = Object.keys(windowKeys) as WindowId[];

type WindowKeyEvent = Pick<KeyboardEvent,
  'key' | 'repeat' | 'isComposing' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented'
>;

function isPlainKey(event: WindowKeyEvent) {
  return !event.defaultPrevented && !event.isComposing &&
    !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
}

export function shortcutFor(event: WindowKeyEvent) {
  if (!isPlainKey(event) || event.repeat) return;
  if (event.key === 'Escape') return 'close';
  const key = event.key.toUpperCase();
  return windowIds.find(id => windowKeys[id] === key);
}

export function windowMoveFor(event: WindowKeyEvent) {
  if (!isPlainKey(event)) return;
  switch (event.key) {
    case 'ArrowLeft': return { x: -16, y: 0 };
    case 'ArrowRight': return { x: 16, y: 0 };
    case 'ArrowUp': return { x: 0, y: -16 };
    case 'ArrowDown': return { x: 0, y: 16 };
  }
}
