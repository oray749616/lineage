import type { GameEvent } from '@lineage/engine';
import { memo, useLayoutEffect, useRef } from 'react';
import { useGameLocale } from '../i18n';
import { useGameStore } from '../store/game-store';

const CombatLine = memo(function CombatLine({ event }: { event: GameEvent }) {
  const { t, entityName } = useGameLocale();
  switch (event.type) {
    case 'COMBAT_ATTACK': {
      const player = event.attacker === 'player';
      return (
        <li className={player ? '' : 'text-danger'}>
          {event.isCrit && t('criticalHit')}
          {event.isMiss ? t(player ? 'missedAttack' : 'dodgedAttack') :
            t(player ? 'damageDealt' : 'damageTaken', { damage: event.damage })}
        </li>
      );
    }
    case 'STATUS_TICK':
      return event.damage ? (
        <li>{entityName(event.statusId)} · {t(event.target === 'player' ? 'damageTaken' : 'damageDealt', { damage: event.damage })}</li>
      ) : null;
    case 'MONSTER_DEFEATED':
      return <li className="font-medium">{t('kill', { name: entityName(event.monsterId) })}</li>;
    case 'PLAYER_DEFEATED':
      return <li className="text-danger">{t('defeat', { name: entityName(event.monsterId) })}</li>;
    case 'CLASS_XP_GAINED':
    case 'CLASS_XP_LOST':
      return <li>{t('xp')} {event.type === 'CLASS_XP_GAINED' ? '+' : '−'}{event.amount}</li>;
    case 'SP_CHANGED':
    case 'GOLD_CHANGED':
      return <li>{event.type === 'SP_CHANGED' ? 'SP' : t('gold')} {event.amount > 0 && '+'}{event.amount}</li>;
    case 'ITEM_ADDED':
    case 'ITEM_REMOVED':
      return (
        <li className={event.type === 'ITEM_ADDED' ? 'text-accent' : 'text-muted'}>
          {t(event.type === 'ITEM_ADDED' ? 'loot' : 'usedSupply', { name: entityName(event.itemId), count: event.quantity })}
        </li>
      );
    default:
      return null;
  }
});

export function CombatLog() {
  const { t } = useGameLocale();
  const log = useGameStore(s => s.combatLog);
  const scroll = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [log]);
  if (!log.length) return null;
  return (
    <div
      role="log"
      aria-label={t('combatLog')}
      className="combat-log absolute bottom-20 left-3 w-[min(100%-1.5rem,20rem)] rounded-2xl border border-border bg-overlay/95 px-3 py-2 text-xs leading-5 shadow-overlay md:bottom-5 md:left-5 md:w-(--side-width)"
    >
      <ol
        ref={scroll}
        tabIndex={0}
        className="max-h-25 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-focus"
        onScroll={({ currentTarget: el }) => {
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
        }}
      >
        {log.map(({ id, event }) => <CombatLine key={id} event={event} />)}
      </ol>
    </div>
  );
}
