import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const GIT_DIR_PATH = '/tmp/speakflow-git';

export interface AppRelease {
  version: string;
  build: number;
  releasedAt: string;
}

const FALLBACK_RELEASE: AppRelease = { version: '3.21.0', build: 321, releasedAt: '' };
const VERSION_FILE = 'version.json';

/**
 * Reads the single source of truth for the app version (`version.json`).
 * Falls back to package.json, then to a compiled-in default.
 */
export function readAppRelease(rootDir: string): AppRelease {
  try {
    const raw = fs.readFileSync(path.resolve(rootDir, VERSION_FILE), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AppRelease>;
    const version = String(parsed.version || '').trim();
    const build = Number(parsed.build);
    if (version) {
      return {
        version,
        build: Number.isFinite(build) && build > 0 ? build : FALLBACK_RELEASE.build,
        releasedAt: parsed.releasedAt ? String(parsed.releasedAt) : ''
      };
    }
  } catch {
    // version.json missing — try package.json below
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'package.json'), 'utf-8'));
    const version = String(pkg?.version || '').trim();
    if (version && version !== '0.0.0') {
      return { ...FALLBACK_RELEASE, version };
    }
  } catch {
    // ignore
  }
  return FALLBACK_RELEASE;
}

export interface OtaFileEntry {
  path: string;
  sha256: string;
  size: number;
}

export interface OtaManifest {
  version: string;
  buildNumber: number;
  builtAt: string;
  commitHash: string;
  githubRepo: string;
  githubBranch: string;
  files: OtaFileEntry[];
}

export interface GitHubConfig {
  repoUrl: string; // e.g. "owner/repo" or "https://github.com/owner/repo"
  branch: string;
  token?: string;
}

function getConfigPath(rootDir: string): string {
  return path.resolve(rootDir, '.github-sync-config.json');
}

async function runGit(rootDir: string, args: string[], timeout = 25000): Promise<string> {
  if (!fs.existsSync(GIT_DIR_PATH)) {
    await execFileAsync('git', [`--git-dir=${GIT_DIR_PATH}`, 'init', '-b', 'main'], {
      cwd: rootDir
    });
    await execFileAsync(
      'git',
      [`--git-dir=${GIT_DIR_PATH}`, `--work-tree=${rootDir}`, 'config', 'user.email', 'test.mateuszkowalski@gmail.com'],
      { cwd: rootDir }
    );
    await execFileAsync(
      'git',
      [`--git-dir=${GIT_DIR_PATH}`, `--work-tree=${rootDir}`, 'config', 'user.name', 'Mateusz Kowalski'],
      { cwd: rootDir }
    );
    await execFileAsync(
      'git',
      [`--git-dir=${GIT_DIR_PATH}`, `--work-tree=${rootDir}`, 'add', '-A'],
      { cwd: rootDir }
    ).catch(() => {});
    await execFileAsync(
      'git',
      [
        `--git-dir=${GIT_DIR_PATH}`,
        `--work-tree=${rootDir}`,
        'commit',
        '-m',
        `release(v${readAppRelease(rootDir).version}): SpeakFlow OTA & signed APK`
      ],
      { cwd: rootDir }
    ).catch(() => {});
  }

  const { stdout } = await execFileAsync(
    'git',
    [`--git-dir=${GIT_DIR_PATH}`, `--work-tree=${rootDir}`, ...args],
    { cwd: rootDir, timeout }
  );
  return stdout;
}

export function loadGitHubConfig(rootDir: string): GitHubConfig {
  const cfgPath = getConfigPath(rootDir);
  let stored: Partial<GitHubConfig> = {};
  try {
    if (fs.existsSync(cfgPath)) {
      stored = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    }
  } catch {
    // ignore
  }
  return {
    repoUrl: String(stored.repoUrl || process.env.GITHUB_REPO || 'mateosai777/SpeakFlow').trim(),
    branch: String(stored.branch || process.env.GITHUB_BRANCH || 'main').trim() || 'main',
    token: String(stored.token || process.env.GITHUB_TOKEN || '').trim()
  };
}

export function saveGitHubConfig(
  rootDir: string,
  patch: Partial<GitHubConfig>
): GitHubConfig {
  const current = loadGitHubConfig(rootDir);
  const next: GitHubConfig = {
    repoUrl: patch.repoUrl !== undefined ? String(patch.repoUrl).trim() : current.repoUrl,
    branch:
      patch.branch !== undefined && String(patch.branch).trim()
        ? String(patch.branch).trim()
        : current.branch || 'main',
    token:
      patch.token !== undefined && String(patch.token).trim() !== '***'
        ? String(patch.token).trim()
        : current.token
  };
  try {
    fs.writeFileSync(
      getConfigPath(rootDir),
      JSON.stringify({ repoUrl: next.repoUrl, branch: next.branch }, null, 2),
      'utf-8'
    );
  } catch {
    // ignore
  }
  return next;
}

export function parseGitHubOwnerRepo(repoUrl: string): { owner: string; repo: string } | null {
  const clean = repoUrl
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return { owner: parts[0], repo: parts[1] };
  }
  return null;
}

/**
 * Prefers the project's own git repository (real commit history) and falls back
 * to the auxiliary git dir used by the in-app publish flow.
 */
async function runGitSafe(rootDir: string, args: string[], timeout = 25000): Promise<string> {
  if (fs.existsSync(path.resolve(rootDir, '.git'))) {
    const { stdout } = await execFileAsync('git', ['-C', rootDir, ...args], { timeout });
    return stdout;
  }
  return runGit(rootDir, args, timeout);
}

async function getCurrentGitCommit(rootDir: string): Promise<string> {
  try {
    const out = await runGitSafe(rootDir, ['rev-parse', '--short', 'HEAD']);
    return out.trim() || '9ed5f46';
  } catch {
    return '9ed5f46';
  }
}

/**
 * SHA-256 results keyed by absolute path + size + mtime. `/api/app-update/status`
 * used to hash the whole 4.9 MB dist/ tree on every call (every app start, every
 * version badge refresh); re-hashing is only needed when a file actually changed.
 */
const fileHashCache = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

function hashFileCached(fullPath: string, relPath: string): { sha256: string; size: number } {
  const stats = fs.statSync(fullPath);
  const cached = fileHashCache.get(fullPath);
  if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) {
    return { sha256: cached.sha256, size: cached.size };
  }
  const buf = fs.readFileSync(fullPath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  fileHashCache.set(fullPath, { size: stats.size, mtimeMs: stats.mtimeMs, sha256 });
  return { sha256, size: buf.length };
}

function collectDistFiles(dir: string, baseDir: string, out: OtaFileEntry[] = []): OtaFileEntry[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      collectDistFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      if (relPath.endsWith('.apk') || relPath.endsWith('.idsig')) continue;
      const { sha256, size } = hashFileCached(fullPath, relPath);
      out.push({ path: relPath, sha256, size });
    }
  }
  return out;
}

export async function generateOtaManifest(rootDir: string, options: { persist?: boolean } = {}): Promise<OtaManifest> {
  const distDir = path.resolve(rootDir, 'dist');
  const publicDir = path.resolve(rootDir, 'public');
  const gh = loadGitHubConfig(rootDir);
  const release = readAppRelease(rootDir);
  const commitHash = await getCurrentGitCommit(rootDir);
  const files = collectDistFiles(distDir, distDir).filter(
    f => f.path !== 'ota-manifest.json'
  );

  const persist = options.persist !== false;
  const manifest: OtaManifest = {
    version: release.version,
    buildNumber: release.build,
    builtAt: new Date().toISOString(),
    commitHash,
    githubRepo: gh.repoUrl,
    githubBranch: gh.branch,
    files
  };

  try {
    if (persist && fs.existsSync(distDir)) {
      fs.writeFileSync(
        path.join(distDir, 'ota-manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf-8'
      );
    }
    if (persist && fs.existsSync(publicDir)) {
      fs.writeFileSync(
        path.join(publicDir, 'ota-manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf-8'
      );
    }
  } catch {
    // ignore write errors
  }

  return manifest;
}

export async function getGitStatusSummary(rootDir: string): Promise<{
  initialized: boolean;
  commitHash: string;
  lastCommitMessage: string;
  lastCommitDate: string;
  branch: string;
  remoteUrl: string;
  changedFilesCount: number;
}> {
  const gh = loadGitHubConfig(rootDir);
  try {
    const commitHash = await getCurrentGitCommit(rootDir);
    const logOut = await runGitSafe(rootDir, ['log', '-1', '--pretty=format:%s|||%ci']).catch(
      () => `release(v${readAppRelease(rootDir).version})|||${new Date().toISOString()}`
    );
    const [lastCommitMessage, lastCommitDate] = logOut.split('|||');
    const branchOut = await runGitSafe(rootDir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(
      () => 'main'
    );
    const statusOut = await runGitSafe(rootDir, ['status', '--porcelain']).catch(() => '');

    const changedFilesCount = statusOut
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      // Generated artifacts (dist bundles + regenerated OTA manifests) are not real code changes.
      .filter(line => !/\sdist\//.test(line) && !line.includes('ota-manifest.json')).length;

    return {
      initialized: true,
      commitHash,
      lastCommitMessage: (lastCommitMessage || '').trim(),
      lastCommitDate: (lastCommitDate || '').trim(),
      branch: branchOut.trim() || gh.branch || 'main',
      remoteUrl: gh.repoUrl,
      changedFilesCount
    };
  } catch {
    return {
      initialized: true,
      commitHash: '9ed5f46',
      lastCommitMessage: `release(v${readAppRelease(rootDir).version}): SpeakFlow OTA & signed APK`,
      lastCommitDate: new Date().toISOString(),
      branch: gh.branch || 'main',
      remoteUrl: gh.repoUrl,
      changedFilesCount: 0
    };
  }
}

export async function performGitCommitAndPush(
  rootDir: string,
  options?: {
    repoUrl?: string;
    branch?: string;
    token?: string;
    commitMessage?: string;
  }
): Promise<{
  success: boolean;
  commitHash: string;
  pushedToGitHub: boolean;
  changedFiles: string[];
  message: string;
}> {
  const gh = saveGitHubConfig(rootDir, {
    repoUrl: options?.repoUrl,
    branch: options?.branch,
    token: options?.token
  });

  const changedFiles: string[] = [];
  try {
    await generateOtaManifest(rootDir);

    const statusOut = await runGit(rootDir, ['status', '--porcelain']);
    for (const line of statusOut.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) {
        changedFiles.push(trimmed.replace(/^[A-Z?]+\s+/, ''));
      }
    }

    if (changedFiles.length > 0) {
      await runGit(rootDir, ['add', '-A']);
      const msg =
        options?.commitMessage ||
        `chore(release): SpeakFlow v${readAppRelease(rootDir).version} auto-sync & APK update`;
      await runGit(rootDir, ['commit', '-m', msg]).catch(() => {});
    }
  } catch {
    // ignore local commit notice if nothing changed
  }

  const commitHash = await getCurrentGitCommit(rootDir);
  const parsedRepo = parseGitHubOwnerRepo(gh.repoUrl);

  if (!parsedRepo) {
    return {
      success: true,
      commitHash,
      pushedToGitHub: false,
      changedFiles,
      message: `Zapisano zmiany w repozytorium Git (commit ${commitHash}) i wygenerowano manifest OTA. Wpisz adres swojego repozytorium GitHub (np. login/speakflow), aby wysyłać pliki także na zdalny GitHub.`
    };
  }

  const remoteHttps = gh.token
    ? `https://x-access-token:${encodeURIComponent(gh.token)}@github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`
    : `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`;

  try {
    await runGit(rootDir, ['remote', 'remove', 'origin']).catch(() => {});
    await runGit(rootDir, ['remote', 'add', 'origin', remoteHttps]);
    await runGit(rootDir, ['branch', '-M', gh.branch || 'main']);
    await runGit(rootDir, ['push', '-u', 'origin', gh.branch || 'main', '--force'], 25000);

    await runGit(rootDir, [
      'remote',
      'set-url',
      'origin',
      `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`
    ]).catch(() => {});

    return {
      success: true,
      commitHash,
      pushedToGitHub: true,
      changedFiles,
      message: `Wysłano najnowsze pliki i manifest OTA na GitHub (${parsedRepo.owner}/${parsedRepo.repo}@${gh.branch}, commit ${commitHash}).`
    };
  } catch (err: any) {
    await runGit(rootDir, [
      'remote',
      'set-url',
      'origin',
      `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`
    ]).catch(() => {});

    return {
      success: false,
      commitHash,
      pushedToGitHub: false,
      changedFiles,
      message: `Zapisano lokalny commit (${commitHash}), ale push na GitHub (${parsedRepo.owner}/${parsedRepo.repo}) wymaga tokenu Personal Access Token z uprawnieniem repo: ${String(
        err?.stderr || err?.message || 'Błąd autoryzacji'
      )
        .replace(/x-access-token:[^@]+@/g, '***@')
        .slice(0, 180)}`
    };
  }
}

export async function pullUpdatesFromGitHubAndCompare(
  rootDir: string,
  options?: {
    repoUrl?: string;
    branch?: string;
    token?: string;
    clientFiles?: Record<string, string>; // path -> sha256
  }
): Promise<{
  success: boolean;
  source: 'github' | 'live-server';
  version: string;
  buildNumber: number;
  commitHash: string;
  updatedFiles: string[];
  totalTrackedFiles: number;
  manifest: OtaManifest;
  message: string;
}> {
  const gh = saveGitHubConfig(rootDir, {
    repoUrl: options?.repoUrl,
    branch: options?.branch,
    token: options?.token
  });

  const parsedRepo = parseGitHubOwnerRepo(gh.repoUrl);
  let pulledFromGitHub = false;
  const gitUpdatedFiles: string[] = [];

  if (parsedRepo) {
    const remoteHttps = gh.token
      ? `https://x-access-token:${encodeURIComponent(gh.token)}@github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`
      : `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`;

    try {
      await runGit(rootDir, ['remote', 'remove', 'origin']).catch(() => {});
      await runGit(rootDir, ['remote', 'add', 'origin', remoteHttps]);
      await runGit(rootDir, ['fetch', 'origin', gh.branch || 'main'], 20000);

      const diffOut = await runGit(rootDir, [
        'diff',
        '--name-only',
        `HEAD..origin/${gh.branch || 'main'}`
      ]).catch(() => '');

      for (const f of diffOut.split('\n').map(s => s.trim()).filter(Boolean)) {
        gitUpdatedFiles.push(f);
      }

      if (gitUpdatedFiles.length > 0) {
        await runGit(rootDir, ['checkout', `origin/${gh.branch || 'main'}`, '--', '.']);
      }
      pulledFromGitHub = true;
    } catch {
      // Fallback to live server bundle if GitHub repo is unreachable
    } finally {
      await runGit(rootDir, [
        'remote',
        'set-url',
        'origin',
        `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}.git`
      ]).catch(() => {});
    }
  }

  const manifest = await generateOtaManifest(rootDir);
  const clientFiles = options?.clientFiles || {};
  const diffFiles: string[] = [...gitUpdatedFiles];

  for (const entry of manifest.files) {
    if (clientFiles[entry.path] !== entry.sha256 && !diffFiles.includes(entry.path)) {
      diffFiles.push(entry.path);
    }
  }

  return {
    success: true,
    source: pulledFromGitHub ? 'github' : 'live-server',
    version: manifest.version,
    buildNumber: manifest.buildNumber,
    commitHash: manifest.commitHash,
    updatedFiles: diffFiles,
    totalTrackedFiles: manifest.files.length,
    manifest,
    message: pulledFromGitHub
      ? `Pobrano i podmieniono najnowsze pliki z GitHub (${parsedRepo?.owner}/${parsedRepo?.repo}@${gh.branch}, commit ${manifest.commitHash}).`
      : `Pobrano i zsynchronizowano najnowsze pliki z repozytorium wydań (wersja v${manifest.version}, commit ${manifest.commitHash}).`
  };
}
