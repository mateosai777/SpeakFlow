/**
 * AUTORYTATYWNE ŹRÓDŁO WERSJI APLIKACJI (100%).
 *
 * Wygenerowane przez scripts/bump-version.mjs — nie edytuj ręcznie.
 * Zmień version.json i uruchom `node scripts/bump-version.mjs patch|minor|major`.
 */

export const APP_VERSION = '3.38.2';
export const APP_BUILD = 352;
export const APP_COMMIT = 'a488e2f';
export const APP_BUILT_AT = '2026-12-06T15:29:08.487Z';

export const APP_IDENTITY = {
  name: 'SpeakFlow',
  packageId: 'app.fluentbuddy.s22',
  version: APP_VERSION,
  build: APP_BUILD,
  commit: APP_COMMIT,
  builtAt: APP_BUILT_AT,
} as const;

export function formatBuildLabel(): string {
  return `v${APP_VERSION} · build ${APP_BUILD}${APP_COMMIT ? ` · #${APP_COMMIT}` : ''}`;
}
