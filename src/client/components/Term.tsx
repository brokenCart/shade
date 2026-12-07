import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Only one tip is open at a time.
let closeOpen: (() => void) | null = null;

/**
 * A game word or icon with a dotted underline. Hovering, focusing or tapping it shows `tip` in a small pop-out;
 * tapping it again, tapping elsewhere or pressing Escape closes it.
 */
export function Term({ tip, children }: { tip: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const openAtTap = useRef(false);
  const hide = useCallback(() => {
    setOpen(false);
    setShift(0);
  }, []);

  const show = () => {
    if (closeOpen && closeOpen !== hide) closeOpen();
    closeOpen = hide;
    setOpen(true);
  };

  // Keep the pop-out on screen near the edges.
  useLayoutEffect(() => {
    if (!open || !pop.current || !wrap.current) return;
    // Layout sizes, not getBoundingClientRect: the pop-out may be mid-animation.
    const anchor = wrap.current.getBoundingClientRect();
    const width = pop.current.offsetWidth;
    const margin = 8;
    const left = anchor.left + anchor.width / 2 - width / 2;
    const clamped = Math.min(Math.max(left, margin), window.innerWidth - margin - width);
    setShift(clamped - left);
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
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
      if (closeOpen === hide) closeOpen = null;
    };
  }, [open, hide]);

  return (
    <span
      ref={wrap}
      className="term"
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
      {open && (
        <span ref={pop} id={id} role="tooltip" className="term-tip" style={{ translate: `calc(-50% + ${shift}px) 0` }}>
          {tip}
        </span>
      )}
    </span>
  );
}
