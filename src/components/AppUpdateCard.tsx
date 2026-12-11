import { getUpdateToken, setUpdateToken, updateAuthHeaders } from '../utils/updateAuth';
import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  GitBranch,
  UploadCloud,
  DownloadCloud,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  FileCode
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { isStandaloneAndroidApk } from '../utils/androidBridge';
import {
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_REPO,
  detectAppVersion,
  FALLBACK_APP_BUILD,
  FALLBACK_APP_VERSION,
  formatAppVersion,
  getInstalledBuildInfo,
  getInstalledFilesMap,
  LAST_CHECK_KEY,
  migrateLegacyRepo,
  saveInstalledBuildInfo,
  type AppVersionInfo,
} from '../utils/appVersion';
import { isNewerVersion } from '../utils/versionCompare';

const DEFAULT_OTA_SERVER_URL =
  'https://ais-dev-zmkm3usybkxtwbqoxp6lb4-524543330935.europe-west2.run.app';

const FALLBACK_VERSION = FALLBACK_APP_VERSION;
const FALLBACK_BUILD = FALLBACK_APP_BUILD;

const STORAGE_GITHUB_CFG_KEY = 'fluent_buddy_github_update_cfg_v1';

interface OtaStatusResponse {
  version: string;
  buildNumber: number;
  builtAt: string;
  trackedFilesCount: number;
  git: {
    initialized: boolean;
    commitHash: string;
    lastCommitMessage: string;
    lastCommitDate: string;
    branch: string;
    remoteUrl: string;
    changedFilesCount: number;
  };
  apk: {
    exists: boolean;
    sizeBytes: number;
    updatedAt: string;
  };
}

interface RemoteManifestResponse {
  version?: string;
  buildNumber?: number;
  commitHash?: string;
  files?: Array<{ path: string; sha256: string; size?: number }>;
}

function parseOwnerRepo(input: string): { owner: string; repo: string } | null {
  const clean = input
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

export const AppUpdateCard: React.FC = () => {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [statusData, setStatusData] = useState<OtaStatusResponse | null>(null);
  const [isUpdateAvailable, setIsUpdateAvailable] = useState<boolean>(false);
  const [pendingUpdateFilesCount, setPendingUpdateFilesCount] = useState<number>(0);
  const [remoteVersion, setRemoteVersion] = useState<string | null>(null);
  const [installedInfo, setInstalledInfo] = useState<AppVersionInfo | null>(null);

  const [githubRepo, setGithubRepo] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_GITHUB_CFG_KEY) || '{}');
      return String(saved.repoUrl ? migrateLegacyRepo(saved.repoUrl) : DEFAULT_GITHUB_REPO);
    } catch {
      return DEFAULT_GITHUB_REPO;
    }
  });
  const [githubBranch, setGithubBranch] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_GITHUB_CFG_KEY) || '{}');
      return String(saved.branch || DEFAULT_GITHUB_BRANCH);
    } catch {
      return DEFAULT_GITHUB_BRANCH;
    }
  });
  const [updateToken, setUpdateTokenState] = useState<string>(() => getUpdateToken());
  const [githubToken, setGithubToken] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_GITHUB_CFG_KEY) || '{}');
      return String(saved.token || '');
    } catch {
      return '';
    }
  });

  const [showGitHubConfig, setShowGitHubConfig] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [updateStepText, setUpdateStepText] = useState('');
  const [updatedFilesList, setUpdatedFilesList] = useState<string[]>([]);
  const [resultMessage, setResultMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);

  const persistGitHubConfig = (repoUrl: string, branch: string, token: string) => {
    try {
      localStorage.setItem(
        STORAGE_GITHUB_CFG_KEY,
        JSON.stringify({ repoUrl: repoUrl.trim(), branch: branch.trim() || 'main', token: token.trim() })
      );
    } catch {
      // ignore
    }
  };

  const evaluateUpdateAvailability = useCallback(
    (manifest: RemoteManifestResponse | null, status: OtaStatusResponse | null) => {
      try {
        const installed = getInstalledBuildInfo();
        const installedFiles = getInstalledFilesMap();
        const remoteFiles = Array.isArray(manifest?.files) ? manifest!.files! : [];
        const nextRemoteVersion = String(manifest?.version || status?.version || '').trim();

        let diffCount = 0;
        if (remoteFiles.length > 0) {
          for (const f of remoteFiles) {
            if (installedFiles[f.path] !== f.sha256) {
              diffCount++;
            }
          }
        }

        const hasBaseline = Boolean(installed?.version) || Object.keys(installedFiles).length > 0;

        // Update when files differ OR a strictly newer version was published.
        const available =
          hasBaseline && (diffCount > 0 || isNewerVersion(nextRemoteVersion, installed?.version));

        setRemoteVersion(nextRemoteVersion || null);
        setIsUpdateAvailable(available);
        setPendingUpdateFilesCount(available ? diffCount : 0);
        try {
          localStorage.setItem(LAST_CHECK_KEY, new Date().toISOString());
        } catch {
          // ignore
        }
      } catch {
        setIsUpdateAvailable(false);
        setPendingUpdateFilesCount(0);
      }
    },
    []
  );

  /** Records the build that is actually running on this device (baseline for diffing). */
  const recordInstalledBuild = useCallback(
    async (fallback?: { version?: string; build?: number; commit?: string }) => {
      let files: Record<string, string> = {};
      let version = String(fallback?.version || '').trim();
      let build = Number(fallback?.build) || 0;
      let commit = fallback?.commit;
      let builtAt: string | undefined;
      try {
        const baselineUrls = ['/api/ota/manifest', '/ota-manifest.json'];
        for (const url of baselineUrls) {
          const res = await fetch(url, { cache: 'no-store' });
          if (!res.ok) continue;
          const m = await res.json();
          version = version || String(m.version || '');
          build = build || Number(m.buildNumber) || 0;
          commit = m.commitHash ? String(m.commitHash) : commit;
          builtAt = m.builtAt ? String(m.builtAt) : undefined;
          files = Object.fromEntries(
            (Array.isArray(m.files) ? m.files : []).map((f: { path: string; sha256: string }) => [
              f.path,
              f.sha256,
            ])
          );
          break;
        }
      } catch {
        // keep whatever the caller passed
      }
      saveInstalledBuildInfo({
        version: version || '3.21.0',
        build: build || 321,
        commit,
        builtAt,
        files: Object.keys(files).length > 0 ? files : undefined,
      });
    },
    []
  );

  const fetchUpdateStatus = useCallback(async () => {
    const inApk = isStandaloneAndroidApk();
    const base = inApk ? DEFAULT_OTA_SERVER_URL : '';
    let latestStatus: OtaStatusResponse | null = null;

    // 1. Running Express backend (web / PWA / dev server)
    try {
      const res = await fetch(`${base}/api/app-update/status`, { cache: 'no-store' });
      if (res.ok) {
        const data: OtaStatusResponse = await res.json();
        latestStatus = data;
        setStatusData(data);
        if (data.git?.remoteUrl && !githubRepo) {
          setGithubRepo(data.git.remoteUrl);
        }
        if (data.git?.branch && !githubBranch) {
          setGithubBranch(data.git.branch);
        }
      }
    } catch {
      // offline (APK without backend) — handled below
    }

    // 2. Offline fallback: the manifest bundled with this build
    if (!latestStatus) {
      try {
        const localRes = await fetch('/ota-manifest.json', { cache: 'no-store' });
        if (localRes.ok) {
          const m = await localRes.json();
          latestStatus = {
            version: m.version || FALLBACK_VERSION,
            buildNumber: m.buildNumber || FALLBACK_BUILD,
            builtAt: m.builtAt || '',
            trackedFilesCount: Array.isArray(m.files) ? m.files.length : 0,
            git: {
              initialized: true,
              commitHash: m.commitHash || 'apk-local',
              lastCommitMessage: 'Wersja zainstalowana w APK',
              lastCommitDate: m.builtAt || '',
              branch: m.githubBranch || DEFAULT_GITHUB_BRANCH,
              remoteUrl: m.githubRepo || '',
              changedFilesCount: 0
            },
            apk: { exists: true, sizeBytes: 1834172, updatedAt: m.builtAt || '' }
          };
          setStatusData(latestStatus);
        }
      } catch {
        // ignore
      }
    }

    // 3. Refresh the baseline from the build this device is actually serving.
    //    In the APK that is the local ota_www/bundled manifest, in the browser the
    //    served manifest — so a plain rebuild never looks like a pending update.
    await recordInstalledBuild();

    setInstalledInfo(await detectAppVersion());

    // 4. Remote manifest. Prefer the same origin that serves the files;
    //    inside the APK the GitHub manifest comes first (no backend there).
    const parsedGh = parseOwnerRepo(githubRepo);
    const ghManifestUrl = parsedGh
      ? `https://raw.githubusercontent.com/${parsedGh.owner}/${parsedGh.repo}/${
          githubBranch || DEFAULT_GITHUB_BRANCH
        }/public/ota-manifest.json?t=${Date.now()}`
      : '';
    const urls = inApk
      ? [ghManifestUrl, `${base}/api/ota/manifest?t=${Date.now()}`, '/ota-manifest.json']
      : [`${base}/api/ota/manifest?t=${Date.now()}`, ghManifestUrl, '/ota-manifest.json'];

    let manifestData: RemoteManifestResponse | null = null;
    for (const url of urls) {
      if (!url) continue;
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) {
          manifestData = (await res.json()) as RemoteManifestResponse;
          break;
        }
      } catch {
        // try the next source
      }
    }

    evaluateUpdateAvailability(manifestData, latestStatus);
  }, [githubRepo, githubBranch, evaluateUpdateAvailability, recordInstalledBuild]);

  useEffect(() => {
    fetchUpdateStatus();
  }, [fetchUpdateStatus]);

  // Countdown timer to automatic application restart after update
  useEffect(() => {
    if (restartCountdown === null) return;
    if (restartCountdown <= 0) {
      triggerApplicationRestart();
      return;
    }
    const timer = setTimeout(() => {
      setRestartCountdown(prev => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [restartCountdown]);

  const triggerApplicationRestart = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          await r.update().catch(() => {});
          await r.unregister().catch(() => {});
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        for (const k of keys) {
          await caches.delete(k).catch(() => {});
        }
      }
    } catch {
      // ignore
    }

    if (isStandaloneAndroidApk() && window.AndroidNativeApp?.restartApp) {
      window.AndroidNativeApp.restartApp();
      return;
    }

    const url = new URL(window.location.href);
    window.location.replace(url.toString());
  };

  const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  /**
   * Direct GitHub REST API uploader (works directly from Android phone APK without needing AI Studio backend session)
   */
  const pushBundledFilesDirectlyToGitHubApi = async (
    owner: string,
    repo: string,
    branch: string,
    token: string
  ): Promise<{ commitHash: string; pushedCount: number }> => {
    if (!token) {
      throw new Error(
        `Aby wysłać pliki na GitHub (${DEFAULT_GITHUB_REPO}), wklej swój Token GitHub PAT (zaczynający się od ghp_...).`
      );
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };

    const putGitHubFile = async (repoPath: string, base64Content: string, message: string) => {
      const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${repoPath}`;
      let existingSha: string | undefined;
      try {
        const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, {
          headers,
          cache: 'no-store'
        });
        if (getRes.ok) {
          const existing = await getRes.json();
          if (existing && existing.sha) {
            existingSha = existing.sha;
          }
        }
      } catch {
        // file does not exist yet
      }

      const bodyObj: Record<string, any> = {
        message,
        content: base64Content,
        branch
      };
      if (existingSha) {
        bodyObj.sha = existingSha;
      }

      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify(bodyObj)
      });
      if (!putRes.ok) {
        const errData = await putRes.json().catch(() => ({}));
        throw new Error(
          errData.message || `GitHub API HTTP ${putRes.status} podczas wysyłania ${repoPath}`
        );
      }
      return putRes.json();
    };

    const localManifestRes = await fetch('/ota-manifest.json', { cache: 'no-store' });
    if (!localManifestRes.ok) {
      throw new Error('Nie znaleziono lokalnego pliku ota-manifest.json.');
    }
    const manifestBuffer = await localManifestRes.arrayBuffer();
    const manifestBase64 = arrayBufferToBase64(manifestBuffer);
    const manifestJson = JSON.parse(new TextDecoder().decode(manifestBuffer));

    // Upload public/ota-manifest.json and root ota-manifest.json first
    const firstCommit = await putGitHubFile(
      'public/ota-manifest.json',
      manifestBase64,
      `chore(ota): update public/ota-manifest.json (v${manifestJson.version || FALLBACK_VERSION})`
    );
    await putGitHubFile(
      'ota-manifest.json',
      manifestBase64,
      `chore(ota): update ota-manifest.json (v${manifestJson.version || FALLBACK_VERSION})`
    );

    const files: Array<{ path: string; sha256: string }> = Array.isArray(manifestJson.files)
      ? manifestJson.files
      : [];

    let pushedCount = 2;
    for (const f of files) {
      const cleanRel = f.path.replace(/^\/+/, '');
      try {
        const fileRes = await fetch(`/${cleanRel}`, { cache: 'no-store' });
        if (!fileRes.ok) continue;
        const buf = await fileRes.arrayBuffer();
        const b64 = arrayBufferToBase64(buf);
        setUpdateStepText(`Wysyłanie na GitHub (${pushedCount}/${files.length + 2}): dist/${cleanRel}...`);
        await putGitHubFile(
          `dist/${cleanRel}`,
          b64,
          `chore(ota): sync dist/${cleanRel}`
        );
        pushedCount++;
      } catch {
        // continue with remaining files
      }
    }

    const commitSha =
      firstCommit?.commit?.sha ? String(firstCommit.commit.sha).slice(0, 7) : manifestJson.commitHash || 'github';
    return { commitHash: commitSha, pushedCount };
  };

  /**
   * Main 1-Click Update Button Handler:
   * 1. Pulls latest files from GitHub (or live release server),
   * 2. Downloads and replaces changed files in browser cache / Android APK ota_www storage,
   * 3. Automatically restarts the application.
   */
  const handleOneClickUpdateAndRestart = async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    setResultMessage(null);
    setUpdatedFilesList([]);
    const effectiveRepo = githubRepo.trim() || DEFAULT_GITHUB_REPO;
    const effectiveBranch = githubBranch.trim() || 'main';
    if (!githubRepo.trim()) {
      setGithubRepo(effectiveRepo);
    }
    persistGitHubConfig(effectiveRepo, effectiveBranch, githubToken);

    try {
      // Case A: Running inside compiled Android APK with Native OTA file engine
      if (isStandaloneAndroidApk() && window.AndroidNativeApp?.performOtaUpdate) {
        setUpdateStepText(
          isEn
            ? '1/3 Connecting to GitHub & checking SHA-256 hashes...'
            : '1/3 Łączenie z GitHub i sprawdzanie sum kontrolnych SHA-256...'
        );

        const parsedGh = parseOwnerRepo(effectiveRepo) || {
          owner: DEFAULT_GITHUB_REPO.split('/')[0],
          repo: DEFAULT_GITHUB_REPO.split('/')[1]
        };
        const ghBaseUrl = `https://raw.githubusercontent.com/${parsedGh.owner}/${parsedGh.repo}/${effectiveBranch}`;

        // Pre-flight check in JS so we never trigger Java's <!doctype html> JSONObject error if repo is empty
        const checkRes = await fetch(
          `${ghBaseUrl}/public/ota-manifest.json?t=${Date.now()}`,
          { cache: 'no-store' }
        ).catch(() => null);

        if (!checkRes || !checkRes.ok) {
          const fallbackCheck = await fetch(
            `${ghBaseUrl}/ota-manifest.json?t=${Date.now()}`,
            { cache: 'no-store' }
          ).catch(() => null);

          if (!fallbackCheck || !fallbackCheck.ok) {
            // If user provided a GitHub Token on the phone, automatically push bundled files to initialize the empty GitHub repo!
            if (githubToken.trim()) {
              setUpdateStepText(
                `Inicjowanie pustego repozytorium GitHub ${DEFAULT_GITHUB_REPO} (wysyłanie plików)...`
              );
              await pushBundledFilesDirectlyToGitHubApi(
                parsedGh.owner,
                parsedGh.repo,
                effectiveBranch,
                githubToken.trim()
              );
            } else {
              setShowGitHubConfig(true);
              throw new Error(
                `Repozytorium GitHub ${parsedGh.owner}/${parsedGh.repo} jest jeszcze puste (brak wysłanych plików na gałęzi ${effectiveBranch}). Wklej poniżej swój Token GitHub PAT (ghp_...) i kliknij „Wyślij najnowsze pliki na GitHub”.`
              );
            }
          }
        }

        const otaRes = await new Promise<{
          success: boolean;
          version?: string;
          commitHash?: string;
          updatedCount?: number;
          updatedFiles?: string[];
          error?: string;
        }>((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(
              new Error(
                isEn ? 'OTA update timed out.' : 'Przekroczono czas pobierania aktualizacji OTA.'
              )
            );
          }, 30000);

          window.__onAndroidOtaComplete = res => {
            clearTimeout(timeout);
            resolve(res);
          };

          window.AndroidNativeApp?.performOtaUpdate?.(ghBaseUrl, true);
        });

        if (!otaRes.success) {
          throw new Error(otaRes.error || 'Błąd aktualizacji OTA w APK');
        }

        const changed = Array.isArray(otaRes.updatedFiles) ? otaRes.updatedFiles : [];
        // Persist the build we just installed in the APK overlay (files + version).
        await recordInstalledBuild({
          version: otaRes.version || FALLBACK_VERSION,
          commit: otaRes.commitHash
        });
        setInstalledInfo(await detectAppVersion());
        setIsUpdateAvailable(false);
        setPendingUpdateFilesCount(0);
        setUpdatedFilesList(changed);
        setResultMessage({
          type: 'success',
          text: isEn
            ? `Updated to ${formatAppVersion({ version: otaRes.version || FALLBACK_VERSION, build: statusData?.buildNumber || FALLBACK_BUILD })} (${otaRes.commitHash || 'latest'}). Replaced ${changed.length} files. Restarting app...`
            : `Zaktualizowano aplikację do ${formatAppVersion({ version: otaRes.version || FALLBACK_VERSION, build: statusData?.buildNumber || FALLBACK_BUILD })} (commit ${otaRes.commitHash || 'latest'}). Pobrano i podmieniono plików: ${changed.length}. Restartowanie aplikacji...`
        });

        setUpdateStepText(
          isEn ? '3/3 Restarting application...' : '3/3 Wykonywanie restartu aplikacji...'
        );
        setRestartCountdown(2);
        return;
      }

      // Case B: Running in Browser / WebAPK
      setUpdateStepText(
        isEn
          ? '1/3 Fetching latest changes from GitHub & comparing file hashes...'
          : '1/3 Pobieranie najnowszych plików z GitHub i porównywanie zmienionych plików...'
      );

      const previousSnapshot: Record<string, string> = getInstalledFilesMap();

      const res = await fetch('/api/app-update/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...updateAuthHeaders() },
        body: JSON.stringify({
          repoUrl: effectiveRepo,
          branch: effectiveBranch,
          token: githubToken.trim(),
          clientFiles: previousSnapshot
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Nie udało się pobrać aktualizacji.');
      }

      setUpdateStepText(
        isEn
          ? '2/3 Downloading and replacing modified files...'
          : '2/3 Pobieranie i podmienianie zmienionych plików w pamięci aplikacji...'
      );

      const manifestFiles: Array<{ path: string; sha256: string }> = Array.isArray(
        data.manifest?.files
      )
        ? data.manifest.files
        : [];

      const changedFiles: string[] = Array.isArray(data.updatedFiles) ? data.updatedFiles : [];

      // Pre-fetch all changed files with cache: 'reload' so browser/WebAPK immediately replaces cached assets
      for (const relPath of changedFiles.slice(0, 25)) {
        await fetch(`/${relPath.replace(/^\/+/, '')}?v=${Date.now()}`, {
          cache: 'reload'
        }).catch(() => {});
      }

      // Persist the freshly installed build (hashes + version) as the new baseline
      const nextSnapshot: Record<string, string> = {};
      for (const f of manifestFiles) {
        nextSnapshot[f.path] = f.sha256;
      }
      saveInstalledBuildInfo({
        version: data.version || FALLBACK_VERSION,
        build: Number(data.buildNumber) || FALLBACK_BUILD,
        commit: data.commitHash ? String(data.commitHash) : undefined,
        builtAt: data.manifest?.builtAt,
        files: nextSnapshot
      });
      setInstalledInfo(await detectAppVersion());

      setIsUpdateAvailable(false);
      setPendingUpdateFilesCount(0);
      setUpdatedFilesList(changedFiles);
      setResultMessage({
        type: 'success',
        text: isEn
          ? `Update complete (v${data.version}, commit ${data.commitHash}). Downloaded & replaced ${changedFiles.length} files (${data.totalTrackedFiles} verified). Restarting application...`
          : `${data.message} Pobrano i podmieniono zmienionych plików: ${changedFiles.length} (zweryfikowano ${data.totalTrackedFiles} plików). Za chwilę nastąpi automatyczny restart aplikacji...`
      });

      setUpdateStepText(
        isEn ? '3/3 Restarting application...' : '3/3 Wykonywanie restartu aplikacji...'
      );
      setRestartCountdown(2);
    } catch (err: any) {
      setResultMessage({
        type: 'error',
        text:
          err?.message ||
          (isEn
            ? 'Could not complete update.'
            : 'Wystąpił błąd podczas pobierania aktualizacji.')
      });
    } finally {
      setIsUpdating(false);
      setUpdateStepText('');
    }
  };

  const handlePushToGitHub = async () => {
    if (isPushing) return;
    setIsPushing(true);
    setResultMessage(null);
    const effectiveRepo = githubRepo.trim() || DEFAULT_GITHUB_REPO;
    const effectiveBranch = githubBranch.trim() || 'main';
    persistGitHubConfig(effectiveRepo, effectiveBranch, githubToken);

    try {
      // If running inside standalone Android APK, push directly to GitHub API using user's token
      if (isStandaloneAndroidApk()) {
        const parsedGh = parseOwnerRepo(effectiveRepo) || {
          owner: DEFAULT_GITHUB_REPO.split('/')[0],
          repo: DEFAULT_GITHUB_REPO.split('/')[1]
        };
        const pushed = await pushBundledFilesDirectlyToGitHubApi(
          parsedGh.owner,
          parsedGh.repo,
          effectiveBranch,
          githubToken.trim()
        );
        setResultMessage({
          type: 'success',
          text: `Wysłano ${pushed.pushedCount} plików bezpośrednio na GitHub (${parsedGh.owner}/${parsedGh.repo}@${effectiveBranch}, commit ${pushed.commitHash}). Teraz możesz kliknąć „Aktualizuj i zrestartuj”.`
        });
        await fetchUpdateStatus();
        return;
      }

      const res = await fetch('/api/app-update/push-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...updateAuthHeaders() },
        body: JSON.stringify({
          repoUrl: effectiveRepo,
          branch: effectiveBranch,
          token: githubToken.trim()
        })
      });
      const text = await res.text();
      if (text.trim().startsWith('<')) {
        // Fallback to direct GitHub REST API push if backend returned HTML proxy page
        const parsedGh = parseOwnerRepo(effectiveRepo) || {
          owner: DEFAULT_GITHUB_REPO.split('/')[0],
          repo: DEFAULT_GITHUB_REPO.split('/')[1]
        };
        const pushed = await pushBundledFilesDirectlyToGitHubApi(
          parsedGh.owner,
          parsedGh.repo,
          effectiveBranch,
          githubToken.trim()
        );
        setResultMessage({
          type: 'success',
          text: `Wysłano ${pushed.pushedCount} plików bezpośrednio na GitHub (${parsedGh.owner}/${parsedGh.repo}@${effectiveBranch}, commit ${pushed.commitHash}).`
        });
        await fetchUpdateStatus();
        return;
      }
      const data = JSON.parse(text);
      setResultMessage({
        type: data.pushedToGitHub ? 'success' : 'info',
        text: data.message || 'Zsynchronizowano repozytorium Git.'
      });
      await fetchUpdateStatus();
    } catch (err: any) {
      setResultMessage({
        type: 'error',
        text: err?.message || 'Nie udało się wysłać zmian na GitHub.'
      });
    } finally {
      setIsPushing(false);
      setUpdateStepText('');
    }
  };

  return (
    <div
      className={`bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-7 border shadow-sm space-y-4 transition-all ${
        isUpdateAvailable
          ? 'border-emerald-400 dark:border-emerald-600 ring-2 ring-emerald-400/30'
          : 'border-indigo-200/80 dark:border-indigo-900/60'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          {/* Interactive Update Icon Button */}
          <button
            type="button"
            onClick={handleOneClickUpdateAndRestart}
            disabled={isUpdating}
            title={
              isEn
                ? 'Click icon to update app from GitHub and restart'
                : 'Naciśnij ikonkę, aby pobrać najnowsze pliki z GitHub, podmienić je i zrestartować aplikację'
            }
            className={`relative w-12 h-12 rounded-2xl text-white flex items-center justify-center shrink-0 shadow-sm transition-all cursor-pointer group ${
              isUpdateAvailable
                ? 'bg-gradient-to-br from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 ring-4 ring-emerald-400/40 animate-pulse'
                : 'bg-gradient-to-br from-indigo-600 to-teal-500 hover:from-indigo-500 hover:to-teal-400'
            }`}
          >
            <RefreshCw
              className={`w-6 h-6 transition-transform ${
                isUpdating ? 'animate-spin' : 'group-hover:rotate-180 duration-500'
              }`}
            />
            {isUpdateAvailable && (
              <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-amber-500 border-2 border-white dark:border-slate-900" />
              </span>
            )}
          </button>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {isEn
                  ? '🔄 App Update & GitHub OTA Sync'
                  : '🔄 Aktualizacja Aplikacji (GitHub OTA & Auto-Restart)'}
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono">
                {formatAppVersion({
                  version: installedInfo?.version || statusData?.version || FALLBACK_VERSION,
                  build: installedInfo?.build || statusData?.buildNumber || FALLBACK_BUILD,
                })}
                {remoteVersion &&
                remoteVersion !== (installedInfo?.version || statusData?.version)
                  ? ` → v${remoteVersion}`
                  : ''}
                {' · #'}
                {installedInfo?.commit || statusData?.git?.commitHash || 'head'}
              </span>
              {isUpdateAvailable ? (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 animate-pulse">
                  {isEn
                    ? pendingUpdateFilesCount > 0
                      ? `✨ Update available (${pendingUpdateFilesCount} files)`
                      : `✨ New version${remoteVersion ? ` v${remoteVersion}` : ''} available`
                    : pendingUpdateFilesCount > 0
                    ? `✨ Dostępna aktualizacja (${pendingUpdateFilesCount} plików)`
                    : `✨ Dostępna nowa wersja${remoteVersion ? ` v${remoteVersion}` : ''}`}
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                  {isEn ? '✓ Up to date' : '✓ Aplikacja aktualna'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isEn
                ? 'Tap the Update icon or button to pull the latest modified files from GitHub, replace them in-place, and automatically restart the app.'
                : 'Naciśnij ikonkę Aktualizacja lub pulsujący przycisk, aby pobrać i podmienić zmienione najnowsze pliki z GitHub, a na koniec automatycznie wykonać restart aplikacji.'}
            </p>
          </div>
        </div>

        {/* Primary 1-Click Update & Restart Button (Pulses when update is available) + GitHub Settings Toggle */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
          <button
            type="button"
            onClick={handleOneClickUpdateAndRestart}
            disabled={isUpdating}
            className={`relative px-4 py-2.5 rounded-2xl disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 transition-all cursor-pointer ${
              isUpdateAvailable && !isUpdating
                ? 'bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-600/30 ring-4 ring-emerald-400/50 animate-pulse'
                : 'bg-indigo-600 hover:bg-indigo-500 shadow-xs'
            }`}
          >
            {isUpdateAvailable && !isUpdating && (
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white" />
              </span>
            )}
            <DownloadCloud className={`w-4 h-4 ${isUpdating ? 'animate-bounce' : ''}`} />
            <span>
              {isUpdating
                ? isEn
                  ? 'Updating & Replacing...'
                  : 'Aktualizowanie...'
                : isEn
                ? 'Update & Restart'
                : 'Aktualizuj i zrestartuj'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowGitHubConfig(prev => !prev)}
            className="px-3 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <GitBranch className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>GitHub</span>
            {showGitHubConfig ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Live Progress / Status Banner */}
      {updateStepText && (
        <div className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex items-center gap-3 text-xs font-bold text-indigo-900 dark:text-indigo-200">
          <RefreshCw className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
          <span>{updateStepText}</span>
        </div>
      )}

      {resultMessage && (
        <div
          className={`p-4 rounded-2xl border text-xs space-y-2 ${
            resultMessage.type === 'success'
              ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200'
              : resultMessage.type === 'error'
              ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-200'
              : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 font-bold">
              {resultMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <span>{resultMessage.text}</span>
            </div>

            {restartCountdown !== null && (
              <button
                type="button"
                onClick={triggerApplicationRestart}
                className="px-3 py-1 rounded-xl bg-emerald-600 text-white font-extrabold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restart ({restartCountdown}s)</span>
              </button>
            )}
          </div>

          {updatedFilesList.length > 0 && (
            <div className="pt-1.5 border-t border-emerald-200/60 dark:border-emerald-800/60">
              <div className="text-[11px] font-extrabold mb-1 flex items-center gap-1">
                <FileCode className="w-3.5 h-3.5" />
                <span>
                  {isEn
                    ? `Replaced files (${updatedFilesList.length}):`
                    : `Pobrane i podmienione pliki (${updatedFilesList.length}):`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                {updatedFilesList.map(file => (
                  <span
                    key={file}
                    className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800 font-mono text-[10px]"
                  >
                    {file}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Expandable GitHub Repository Configuration & Manual Push/Pull Panel */}
      {showGitHubConfig && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {isEn
                    ? 'GitHub Repository Configuration (Push & Pull OTA Updates)'
                    : 'Konfiguracja Repozytorium GitHub (Wysyłanie zmian i pobieranie aktualizacji OTA)'}
                </span>
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'Provide your GitHub repository (e.g. username/speakflow) and optional Personal Access Token to push every build directly to GitHub and pull OTA updates from it.'
                  : 'Podaj adres swojego repozytorium GitHub (np. twoj-login/speakflow) oraz opcjonalny token PAT (do wysyłania zmian git push), aby aplikacja pobierała aktualizacje prosto z Twojego GitHuba.'}
              </p>
            </div>

            {statusData?.git?.lastCommitMessage && (
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                Git: {statusData.git.commitHash} · {statusData.trackedFilesCount} plików OTA
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                {isEn ? 'GitHub Repository (owner/repo)' : 'Repozytorium GitHub (login/nazwa)'}
              </label>
              <input
                type="text"
                value={githubRepo}
                onChange={e => setGithubRepo(e.target.value)}
                placeholder="np. mateusz/speakflow"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono outline-none focus:border-indigo-600"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Ten sam token chroni całe /api, jeśli serwer ma ustawione REQUIRE_API_TOKEN=1.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                {isEn ? 'Branch' : 'Gałąź (Branch)'}
              </label>
              <input
                type="text"
                value={githubBranch}
                onChange={e => setGithubBranch(e.target.value)}
                placeholder="main"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                {isEn ? 'GitHub Token (PAT for Push)' : 'Token GitHub PAT (do wysyłania Push)'}
              </label>
              <input
                type="password"
                value={githubToken}
                onChange={e => setGithubToken(e.target.value)}
                placeholder="ghp_... (opcjonalny dla publicznych Pull)"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                {isEn
                  ? 'Update token (APP_UPDATE_TOKEN from server .env)'
                  : 'Token aktualizacji (APP_UPDATE_TOKEN z .env serwera)'}
              </label>
              <input
                type="password"
                value={updateToken}
                onChange={e => {
                  setUpdateTokenState(e.target.value);
                  setUpdateToken(e.target.value);
                }}
                placeholder="wymagany do Pull/Push z innego urządzenia"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono outline-none focus:border-indigo-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {statusData?.apk?.exists
                ? `📦 APK (Android) · v${statusData.version} · ${(
                    statusData.apk.sizeBytes /
                    (1024 * 1024)
                  ).toFixed(2)} MB`
                : '📦 APK (Android) gotowy'}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePushToGitHub}
                disabled={isPushing}
                className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <UploadCloud className={`w-3.5 h-3.5 ${isPushing ? 'animate-bounce' : ''}`} />
                <span>
                  {isPushing
                    ? isEn
                      ? 'Pushing to GitHub...'
                      : 'Wysyłanie na GitHub...'
                    : isEn
                    ? 'Push Latest Files to GitHub'
                    : 'Wyślij najnowsze pliki na GitHub'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
