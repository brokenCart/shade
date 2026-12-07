// Brand pieces with no game-logic imports, so the feed splash stays small.

/** "Shade" with each letter in a different crayon color. */
export function Wordmark({ size = 26, text = 'Shade' }: { size?: number; text?: string }) {
  return (
    <span className="wordmark" style={{ fontSize: size }} aria-label={text} role="img">
      {Array.from(text, (ch, i) => (
        <span key={i} aria-hidden>
          {ch === ' ' ? '\u00a0' : ch}
        </span>
      ))}
    </span>
  );
}

/** A row of seven crayons, used as a decoration. */
export function Crayons() {
  return (
    <div className="crayons" aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}
