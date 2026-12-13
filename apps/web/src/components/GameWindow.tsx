import { CloseButton } from '@heroui/react';
import { DotsSixIcon } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useGameLocale } from '../i18n';
import { gameStoreActions } from '../store/game-store';
import type { WindowId } from '../store/windows';

const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
};

interface WindowProps {
  id: WindowId;
  layer: number;
  active: boolean;
  children: ReactNode;
}

export function GameWindow({ id, layer, active, children }: WindowProps) {
  const { t } = useGameLocale();
  const title = t(id === 'character' ? 'characterInfo' : id === 'combat' ? 'autoPlay' : id);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ pointer: number; dx: number; dy: number } | null>(null);
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const raise = () => gameStoreActions.openWindow(id);

  useLayoutEffect(() => {
    const element = panel.current;
    if (active && element && !element.contains(document.activeElement)) {
      element.focus({ preventScroll: true });
    }
  }, [active]);

  return (
    <section
      ref={panel}
      role="dialog"
      id={`window-${id}`}
      aria-labelledby={`title-${id}`}
      tabIndex={-1}
      data-active={active}
      onPointerDownCapture={raise}
      onFocusCapture={raise}
      onKeyDown={(event) => {
        const delta = arrows[event.key];
        if (!delta || event.target !== event.currentTarget) return;
        event.preventDefault();
        setPosition({
          x: event.currentTarget.offsetLeft + delta[0],
          y: event.currentTarget.offsetTop + delta[1],
        });
      }}
      style={{
        zIndex: layer,
        ...(position && { '--window-x': `${position.x}px`, '--window-y': `${position.y}px` }),
      }}
      className="game-window pointer-events-auto absolute flex flex-col overflow-hidden rounded-2xl border border-border bg-overlay text-overlay-foreground shadow-overlay outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-separator bg-surface-secondary pr-2">
        <div
          className="flex min-w-0 grow touch-none items-center gap-2 px-4 py-3 select-none md:cursor-grab md:active:cursor-grabbing"
          title={t('windowMove')}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || !panel.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              pointer: event.pointerId,
              dx: event.clientX - panel.current.offsetLeft,
              dy: event.clientY - panel.current.offsetTop,
            };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.pointer !== event.pointerId) return;
            setPosition({ x: event.clientX - start.dx, y: event.clientY - start.dy });
          }}
          onLostPointerCapture={() => { drag.current = null; }}
        >
          <h2 id={`title-${id}`} className="text-sm font-semibold">{title}</h2>
          <DotsSixIcon aria-hidden className="hidden text-muted md:block" />
        </div>
        <CloseButton aria-label={t('windowClose', { name: title })} onPress={() => gameStoreActions.closeWindow(id)} />
      </header>
      <div className="min-h-0 grow overflow-auto overscroll-contain p-4">{children}</div>
    </section>
  );
}
