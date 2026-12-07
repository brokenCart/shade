import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Only one tip is open at a time.
let closeOpen: (() => void) | null = null;

/**
 * A game word or icon with a dotted underline. With `bare`, only the parts wrapped in `.term-word` are underlined,
 * so numbers and emoji next to the word aren't (the whole thing still opens the tip).
 * Hovering, focusing or tapping it shows `tip` in a small pop-out;
 * tapping it again, tapping elsewhere, scrolling or pressing Escape closes it. The pop-out is rendered at the
 * top of the page so tilted or animated cards around the word can't cover it.
 */
export function Term({ tip, bare = false, children }: { tip: string; bare?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const openAtTap = useRef(false);
  const hide = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  const show = () => {
    if (closeOpen && closeOpen !== hide) closeOpen();
    closeOpen = hide;
    setOpen(true);
  };

  // Below the word (above it if there's no room), kept on screen near the edges.
  useLayoutEffect(() => {
    if (!open || !pop.current || !wrap.current) return;
    // Layout sizes, not getBoundingClientRect: the pop-out may be mid-animation.
    const anchor = wrap.current.getBoundingClientRect();
    const width = pop.current.offsetWidth;
    const height = pop.current.offsetHeight;
    const margin = 8;
    const gap = 10;
    const left = Math.min(Math.max(anchor.left + anchor.width / 2 - width / 2, margin), window.innerWidth - margin - width);
    const below = anchor.bottom + gap;
    const top = below + height > window.innerHeight - margin ? Math.max(margin, anchor.top - gap - height) : below;
    setPos({ left, top });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && wrap.current?.contains(e.target)) return;
      hide();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      if (closeOpen === hide) closeOpen = null;
    };
  }, [open, hide]);

  return (
    <span
      ref={wrap}
      className={bare ? 'term bare' : 'term'}
      tabIndex={0}
      aria-describedby={open ? id : undefined}
      onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
      onPointerDown={(e) => {
        // Remember the state before focus opens it, so a tap toggles.
        if (e.pointerType !== 'mouse') openAtTap.current = open;
      }}
      onFocus={show}
      onBlur={hide}
      onClick={(e) => {
        e.stopPropagation();
        const touch = e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType !== 'mouse';
        if (touch && openAtTap.current) hide();
        else show();
      }}
    >
      {children}
      {open &&
        createPortal(
          <span
            ref={pop}
            id={id}
            role="tooltip"
            className="term-tip"
            style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
          >
            {tip}
          </span>,
          document.body
        )}
    </span>
  );
}
