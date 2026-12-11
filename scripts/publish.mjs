#!/usr/bin/env node
/**
 * Publishes a new release:
 *   1. bumps the patch version by exactly +1 (3.22.0 -> 3.22.1),
 *   2. rebuilds the frontend,
 *   3. regenerates the OTA manifest from dist/,
 *   4. commits everything,
 *   5. pushes to the canonical repo mateosai777/SpeakFlow (guarded, never a mirror).
 *
 * Usage: node scripts/publish.mjs "commit message"
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const message = process.argv[2] || 'chore(release): publish new build';
const bumpKind = ['patch', 'minor', 'major'].includes(String(process.argv[3]))
  ? String(process.argv[3])
  : 'patch';

const run = (cmd, args, options = {}) => {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...options });
};

const runQuiet = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { cwd: root, encoding: 'utf-8' }).trim();
  } catch {
    return '';
  }
};

// 1. version bump
run('node', ['scripts/bump-version.mjs', bumpKind]);
const release = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf-8'));

// 2. build
run('npm', ['run', 'build']);

// 2b. APK must match version.json — otherwise OTA advertises a build that does
// not exist (found in the 2026-12-06 audit). SKIP_APK=1 only for web-only pushes.
if (process.env.SKIP_APK !== '1') {
  run('bash', ['android-apk/build-apk.sh']);
  const apkPath = path.join(root, 'public', 'SpeakFlow-Android.apk');
  if (!fs.existsSync(apkPath)) throw new Error('APK build produced no file');
  const apkAgeMs = Date.now() - fs.statSync(apkPath).mtimeMs;
  if (apkAgeMs > 10 * 60 * 1000) throw new Error('APK is older than this publish run');

  // Verify the binary really carries this release (not just a fresh timestamp).
  const aaptCandidates = [
    process.env.AAPT2,
    '/tmp/android-sdk/build-tools/35.0.0/aapt2',
    '/opt/android-sdk/build-tools/35.0.0/aapt2'
  ].filter(Boolean);
  const aapt = aaptCandidates.find(candidate => fs.existsSync(candidate));
  if (!aapt) {
    console.warn('WARN: aapt2 not found - APK version not verified');
  } else {
    const badging = runQuiet(aapt, ['dump', 'badging', apkPath]);
    const versionName = (badging.match(/versionName='([^']+)'/) || [])[1];
    const versionCode = (badging.match(/versionCode='(\d+)'/) || [])[1];
    if (versionName !== release.version || Number(versionCode) !== Number(release.build)) {
      throw new Error(
        `APK mismatch: has ${versionName} (${versionCode}), version.json says ${release.version} (${release.build})`
      );
    }
  }
}

// 3. manifest from the freshly built dist/
run('npx', [
  'tsx',
  '-e',
  "import { generateOtaManifest } from './server/otaUpdate.service'; generateOtaManifest(process.cwd()).then(m => console.log('manifest', m.version, m.commitHash, m.files.length, 'files'));",
]);

// 4. commit
run('git', ['add', '-A']);
run('git', ['commit', '-m', `${message} (v${release.version})`]);

// 5. push to the single canonical repository (never to any mirror)
const originUrl = runQuiet('git', ['remote', 'get-url', 'origin']);
const canonical = /github\.com[:/]mateosai777\/SpeakFlow(\.git)?$/i.test(originUrl);
if (!canonical) {
  console.error(`Refusing to publish: origin is "${originUrl}", expected mateosai777/SpeakFlow.`);
  process.exit(1);
}
run('git', ['push', 'origin', 'main']);

// 6. immutable release marker
const tag = `v${release.version}`;
if (!runQuiet('git', ['tag', '-l', tag])) {
  run('git', ['tag', tag]);
  run('git', ['push', 'origin', tag]);
}

console.log(`\nPublished v${release.version} (build ${release.build}) to mateosai777/SpeakFlow.`);
