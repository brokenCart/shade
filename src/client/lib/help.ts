/** Lets the header's "?" button open the tutorial, which the app shell shows over the current screen. */
let handler: (() => void) | null = null;

export function setHelpHandler(fn: () => void): () => void {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

export function openHelp(): void {
  handler?.();
}
