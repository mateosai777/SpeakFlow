/**
 * Adds the shared API token to same-origin /api requests.
 *
 * The server only enforces it when REQUIRE_API_TOKEN=*** is set, so this wrapper
 * is harmless in the default configuration. The token is the same value the
 * update card already stores (speakflow_update_token_v1).
 */

const TOKEN_KEY = 'speakflow_update_token_v1';

export function installApiTokenFetch(): void {
  if (typeof window === 'undefined' || (window as any).__speakFlowFetchPatched) return;
  (window as any).__speakFlowFetchPatched = true;

  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(raw, window.location.href);
      const token = localStorage.getItem(TOKEN_KEY);
      if (token && url.origin === window.location.origin && url.pathname.startsWith('/api')) {
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (!headers.has('x-app-update-token')) headers.set('x-app-update-token', token);
        return original(input, { ...(init || {}), headers });
      }
    } catch {
      // fall through to the untouched fetch
    }
    return original(input, init);
  };
}
