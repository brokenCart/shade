import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Heatmap } from '../../shared/api';
import { cellAt, cellLabel, COLS, parseCellKey, ROWS, type Cell } from '../../shared/grid';
import { buzz, easeOut, easeOutBack, reducedMotion } from '../lib/feel';

type Props = {
  selected?: Cell | null;
  onSelect?: (cell: Cell) => void;
  /** Enter or Space on the focused grid (locks in the current pick). */
  onConfirm?: () => void;
  /** Revealed target (animated ripple when it first appears). */
  target?: Cell | null;
  /** The player's own guess marker. */
  mine?: Cell | null;
  heat?: Heatmap | null;
  /** Change this to replay placing the guesses and the pin (after a refresh). */
  replay?: number;
  label: string;
};

const SELECT_MS = 180;
const RIPPLE_MS = 1100;
const HEAT_DELAY_MS = 350;
const HEAT_MS = 400;
/** The dashed line from the player's pick to the target draws itself after the heatmap. */
const LINE_DELAY_MS = 600;
const LINE_MS = 450;
// Replay after a refresh: the dots pop in left to right, then the pin drops. About half a second in all.
const DOT_SWEEP_MS = 240;
const DOT_POP_MS = 170;
const PIN_DROP_MS = 240;

/** Theme colors from the stylesheet, so the canvas matches light (cream paper) and dark (night paper). */
function inkColors() {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { ink: read('--ink', '#2a2238'), paper: read('--card', '#fffdf7') };
}

export function GridCanvas({ selected = null, onSelect, onConfirm, target = null, mine = null, heat = null, replay = 0, label }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const anim = useRef({ selAt: 0, revealAt: 0, replayAt: 0, raf: 0 });
  const props = useRef({ selected, target, mine, heat });
  useLayoutEffect(() => {
    props.current = { selected, target, mine, heat };
  });

  const cellW = width / COLS;
  const cellH = cellW * (width < 480 ? 1.6 : 1.2);
  const height = Math.round(cellH * ROWS);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);

  const draw = useCallback(
    (now: number): boolean => {
      const canvas = canvasRef.current;
      if (!canvas || width === 0) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { ink, paper } = inkColors();
      const { selected: sel, target: tgt, mine: me, heat: hm } = props.current;
      const still = reducedMotion();
      let animating = false;

      ctx.clearRect(0, 0, width, height);
      const gap = cellW > 14 ? 1 : 0.5;
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          ctx.fillStyle = cellAt(r, c).hex;
          ctx.fillRect(c * cellW + gap / 2, r * cellH + gap / 2, cellW - gap, cellH - gap);
        }
      }
      const center = (cell: Cell) => [(cell.c + 0.5) * cellW, (cell.r + 0.5) * cellH] as const;

      // Target: ripple from the cell, then a bold double outline.
      if (tgt) {
        const [x, y] = center(tgt);
        const t = still ? 1 : (now - anim.current.revealAt) / RIPPLE_MS;
        if (t < 1) {
          animating = true;
          for (let i = 0; i < 3; i++) {
            const p = easeOut(t * 1.4 - i * 0.2);
            if (p <= 0 || p >= 1) continue;
            ctx.globalAlpha = 1 - p;
            ctx.lineWidth = 2;
            ctx.strokeStyle = ink;
            ctx.beginPath();
            ctx.arc(x, y, 4 + p * Math.max(width, height) * 0.35, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        const grow = 1 + 0.25 * easeOut(Math.min(1, t * 2));
        const w = cellW * grow;
        const h = cellH * grow;
        ctx.fillStyle = cellAt(tgt.r, tgt.c).hex;
        ctx.fillRect(x - w / 2, y - h / 2, w, h);
        ctx.lineWidth = 3;
        ctx.strokeStyle = paper;
        ctx.strokeRect(x - w / 2 - 1.5, y - h / 2 - 1.5, w + 3, h + 3);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ink;
        ctx.strokeRect(x - w / 2 - 3.5, y - h / 2 - 3.5, w + 7, h + 7);
      }

      // Heatmap (fades in after the ripple starts).
      if (hm && tgt) {
        const t = still ? 1 : (now - anim.current.revealAt - HEAT_DELAY_MS) / HEAT_MS;
        if (t < 1) animating = true;
        const alpha = easeOut(t);
        if (alpha > 0) {
          ctx.globalAlpha = alpha;
          if (hm.testLayer) {
            ctx.setLineDash([2, 2]);
            ctx.lineWidth = 1.25;
            ctx.strokeStyle = ink;
            for (const key of hm.testLayer) {
              const cell = parseCellKey(key);
              if (!cell) continue;
              const [x, y] = center(cell);
              ctx.beginPath();
              ctx.arc(x, y, Math.min(cellW, cellH) * 0.3, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.setLineDash([]);
          }
          const max = Math.max(1, ...Object.values(hm.cells));
          const dots = Object.entries(hm.cells)
            .map(([key, n]) => ({ cell: parseCellKey(key), n }))
            .filter((d): d is { cell: Cell; n: number } => d.cell !== null)
            .sort((a, b) => a.cell.c - b.cell.c || a.cell.r - b.cell.r);
          for (const [i, { cell, n }] of dots.entries()) {
            const [x, y] = center(cell);
            let pop = 1;
            if (!still && anim.current.replayAt) {
              const start = anim.current.replayAt + (dots.length > 1 ? (i / (dots.length - 1)) * DOT_SWEEP_MS : 0);
              const p = (now - start) / DOT_POP_MS;
              if (p < 1) animating = true;
              if (p <= 0) continue;
              pop = easeOutBack(p);
            }
            const rad = Math.min(cellW, cellH) * (0.18 + 0.3 * Math.sqrt(n / max)) * pop;
            ctx.beginPath();
            ctx.arc(x, y, rad, 0, Math.PI * 2);
            ctx.fillStyle = ink;
            ctx.globalAlpha = alpha * 0.72;
            ctx.fill();
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 1;
            ctx.strokeStyle = paper;
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }

      // How far off the pick was: a dashed line from it to the target. Hues wrap around the grid's
      // left and right edges, so when going around is shorter, the line leaves one edge and comes back in the other.
      if (me && tgt && (Math.abs(me.r - tgt.r) > 1 || Math.abs(me.c - tgt.c) > 1)) {
        const t = still ? 1 : (now - anim.current.revealAt - LINE_DELAY_MS) / LINE_MS;
        if (t < 1) animating = true;
        const p = easeOut(Math.min(1, t));
        if (p > 0) {
          let dc = tgt.c - me.c;
          if (dc > COLS / 2) dc -= COLS;
          if (dc < -COLS / 2) dc += COLS;
          const [mx, my] = center(me);
          const dx = dc * cellW;
          const dy = (tgt.r - me.r) * cellH;
          // Stop at the target's outline instead of drawing over it.
          const len = Math.hypot(dx, dy);
          const stop = Math.max(0, 1 - (Math.max(cellW, cellH) * 0.75 + 4) / len) * p;
          const segment = (x: number) => {
            ctx.beginPath();
            ctx.moveTo(x, my);
            ctx.lineTo(x + dx * stop, my + dy * stop);
            ctx.lineCap = 'round';
            ctx.setLineDash([]);
            ctx.lineWidth = 5;
            ctx.strokeStyle = paper;
            ctx.stroke();
            ctx.setLineDash([6, 5]);
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = ink;
            ctx.stroke();
          };
          segment(mx);
          // The wrapped part, drawn from the copy of the pick one grid-width over.
          if (mx + dx < 0) segment(mx + width);
          if (mx + dx > width) segment(mx - width);
          ctx.setLineDash([]);
        }
      }

      // Player's guess: a map pin pointing at the cell, so it can't be mistaken for the crowd's dots.
      // It hangs below the cell on the top rows, where there's no room above.
      let pinDrop = 1;
      if (me && !still && anim.current.replayAt) {
        const p = (now - anim.current.replayAt - DOT_SWEEP_MS * 0.6) / PIN_DROP_MS;
        if (p < 1) animating = true;
        pinDrop = p <= 0 ? 0 : easeOutBack(p);
      }
      if (me && pinDrop > 0) {
        const [x, y] = center(me);
        const head = Math.max(8, Math.min(cellW, cellH) * 0.7);
        const rise = head * 2.3;
        const flip = y - rise - head < 2;
        const tilt = Math.acos(head / rise);
        ctx.save();
        ctx.translate(x, y);
        if (flip) ctx.scale(1, -1);
        // Dropping in: falls from above its spot (from below when it hangs under the cell) and lands.
        ctx.translate(0, -(1 - pinDrop) * head * 2.5);
        ctx.globalAlpha = Math.min(1, pinDrop * 2);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, -rise, head, Math.PI / 2 + tilt, Math.PI / 2 - tilt + Math.PI * 2);
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = paper;
        ctx.stroke();
        ctx.fillStyle = paper;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = ink;
        ctx.stroke();
        // The head shows the color they picked.
        ctx.beginPath();
        ctx.arc(0, -rise, head * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = cellAt(me.r, me.c).hex;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        ctx.globalAlpha = 1;
      }

      // Selection: the tapped cell grows slightly with a high-contrast outline.
      if (sel && !tgt) {
        const t = still ? 1 : (now - anim.current.selAt) / SELECT_MS;
        if (t < 1) animating = true;
        const grow = 1 + 0.45 * easeOut(t);
        const [x, y] = center(sel);
        const w = cellW * grow;
        const h = cellH * grow;
        ctx.fillStyle = cellAt(sel.r, sel.c).hex;
        ctx.fillRect(x - w / 2, y - h / 2, w, h);
        ctx.lineWidth = 2;
        ctx.strokeStyle = paper;
        ctx.strokeRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ink;
        ctx.strokeRect(x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6);
      }
      return animating;
    },
    [width, height, cellW, cellH]
  );

  const kick = useCallback(() => {
    cancelAnimationFrame(anim.current.raf);
    const loop = (now: number) => {
      if (draw(now)) anim.current.raf = requestAnimationFrame(loop);
    };
    anim.current.raf = requestAnimationFrame(loop);
  }, [draw]);

  useEffect(() => {
    anim.current.selAt = performance.now();
    kick();
  }, [selected?.r, selected?.c, kick]);

  useEffect(() => {
    anim.current.revealAt = performance.now();
    kick();
  }, [target?.r, target?.c, kick]);

  useEffect(() => {
    if (!replay) return;
    anim.current.replayAt = performance.now();
    kick();
  }, [replay, kick]);

  useEffect(() => {
    kick();
    const raf = anim.current;
    return () => cancelAnimationFrame(raf.raf);
  }, [heat, mine, width, kick]);

  const pick = (cell: Cell) => {
    if (!onSelect) return;
    buzz(6);
    onSelect(cell);
  };

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!onSelect || cellW === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const c = Math.min(COLS - 1, Math.max(0, Math.floor((e.clientX - rect.left) / cellW)));
    const r = Math.min(ROWS - 1, Math.max(0, Math.floor((e.clientY - rect.top) / cellH)));
    pick({ r, c });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!onSelect) return;
    const cur = selected ?? { r: Math.floor(ROWS / 2), c: Math.floor(COLS / 2) };
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if ((e.key === 'Enter' || e.key === ' ') && selected) {
      e.preventDefault();
      onConfirm?.();
      return;
    }
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    pick({ r: Math.min(ROWS - 1, Math.max(0, cur.r + m[0])), c: (cur.c + m[1] + COLS) % COLS });
  };

  const described = selected && !target ? `Selected ${cellLabel(selected.r, selected.c)}` : '';

  return (
    <div className="grid-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="grid-canvas"
        style={{ aspectRatio: width >= 480 ? '30 / 14.4' : '30 / 19.2', cursor: onSelect ? 'crosshair' : 'default' }}
        role={onSelect ? 'application' : 'img'}
        aria-label={`${label}. ${described}${onSelect ? ` Use arrow keys to move${onConfirm ? ' and Enter to lock in' : ''}.` : ''}`}
        tabIndex={onSelect ? 0 : -1}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
