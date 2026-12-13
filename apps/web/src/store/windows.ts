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

export function shortcutFor(event: Pick<KeyboardEvent,
  'key' | 'repeat' | 'isComposing' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented'
>) {
  if (event.defaultPrevented || event.repeat || event.isComposing ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.key === 'Escape') return 'close';
  const key = event.key.toUpperCase();
  return windowIds.find(id => windowKeys[id] === key);
}
