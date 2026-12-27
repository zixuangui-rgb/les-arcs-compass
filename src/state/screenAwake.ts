import { useEffect } from 'react';

/** Phones dim after 30 seconds, just when a stranger is reading out a number. Not every browser can stop that. */
export function useScreenAwake(): void {
  useEffect(() => {
    let open = true;
    let lock: WakeLockSentinel | null = null;
    const letGo = (held: WakeLockSentinel | null) => {
      held?.release().catch(() => {});
    };
    // The browser drops the lock whenever the page is hidden, so ask again on return.
    const hold = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const held = (await navigator.wakeLock?.request('screen')) ?? null;
        if (!open) {
          letGo(held);
          return;
        }
        letGo(lock);
        lock = held;
      } catch {
        // Low battery or not allowed. The card works without it.
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      open = false;
      document.removeEventListener('visibilitychange', hold);
      letGo(lock);
    };
  }, []);
}
