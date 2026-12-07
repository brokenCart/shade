/** Haptics where supported; silently nothing elsewhere. */
export function buzz(pattern: number | number[] = 8): void {
  try {
    if (!reducedMotion() && 'vibrate' in navigator) navigator.vibrate(pattern);
  } catch {
    // unsupported
  }
}

export function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** localStorage wrapper that never throws (private mode, blocked storage, previews). */
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // ignore
    }
  },
};

export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
/** Ease out with a small overshoot, for things that pop or land. */
export const easeOutBack = (t: number) => {
  const x = Math.min(1, Math.max(0, t)) - 1;
  return 1 + 2.7 * x * x * x + 1.7 * x * x;
};
