/**
 * Batches streaming text updates so React renders at most ~8 times per second
 * instead of once per SSE delta. Without this, a long reply re-renders the whole
 * 2.6k-line AiBuddy view (and the App shell) dozens of times per second.
 */

export interface StreamBatcher {
  push: (fullText: string) => void;
  flush: () => void;
  cancel: () => void;
}

export function createStreamBatcher(
  apply: (fullText: string) => void,
  intervalMs = 120
): StreamBatcher {
  let latest = '';
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (latest) apply(latest);
  };

  return {
    push(fullText: string) {
      latest = fullText;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (latest) apply(latest);
      }, intervalMs);
    },
    flush,
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      latest = '';
    }
  };
}
