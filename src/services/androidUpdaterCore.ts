// Обновление приложения Mix на Android через GitHub Releases: проверка, скачивание APK и сразу запуск установки.
// Логика не зависит от Android: всё, что касается системы (сеть, файлы, установщик), приходит снаружи, поэтому её можно проверять тестами.

import { formatVersion, isNewerVersion, parseVersion, compareVersions } from '../lib/version';

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}
export interface ReleaseInfo {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: ReleaseAsset[];
}
export interface ApkRelease {
  tag: string;
  url: string;
  name: string;
}

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'uptodate' | 'error';
export interface UpdaterState {
  phase: UpdatePhase;
  currentVersion: string;
  lastChecked?: number;
  version?: string;
  percent?: number;
  speed?: number;
  message?: string;
}

export interface AndroidUpdaterDeps {
  getInstalledVersion(): Promise<string>;
  fetchReleases(): Promise<ReleaseInfo[]>;
  // Скачивает файл и возвращает путь к нему на устройстве
  download(url: string, fileName: string, onProgress: (bytes: number, total: number) => void): Promise<string>;
  canInstall(): Promise<boolean>;
  openInstallSettings(): Promise<void>;
  install(path: string): Promise<void>;
  now?: () => number;
}

const APK_NAME = /^Mix-[\d.]+\.apk$/i;

// Самый новый опубликованный релиз, к которому уже прикреплён APK
export function findLatestApkRelease(releases: ReleaseInfo[]): ApkRelease | null {
  let best: { rel: ApkRelease; ver: NonNullable<ReturnType<typeof parseVersion>> } | null = null;
  for (const r of releases) {
    if (r.draft || r.prerelease) continue;
    const asset = r.assets?.find((a) => APK_NAME.test(a.name));
    const version = asset?.name.slice(4, -4) ?? '';
    const ver = parseVersion(version);
    if (!ver || !asset) continue;
    if (!best || compareVersions(ver, best.ver) > 0) best = { rel: { tag: version, url: asset.browser_download_url, name: asset.name }, ver };
  }
  return best?.rel ?? null;
}

export function createAndroidUpdater(deps: AndroidUpdaterDeps) {
  const now = deps.now ?? Date.now;
  let state: UpdaterState = { phase: 'idle', currentVersion: '' };
  let release: ApkRelease | null = null;
  let filePath: string | null = null;
  let downloadBusy = false; // защита от двойного нажатия: второе нажатие не начинает вторую загрузку
  const listeners = new Set<(s: UpdaterState) => void>();

  const set = (patch: Partial<UpdaterState> & { phase: UpdatePhase }) => {
    state = { currentVersion: state.currentVersion, lastChecked: state.lastChecked, ...patch };
    listeners.forEach((cb) => cb(state));
  };
  const messageOf = (e: unknown, fallback: string) => String((e as any)?.message || e || fallback).split('\n')[0].slice(0, 160);

  const api = {
    getState: () => state,
    subscribe(cb: (s: UpdaterState) => void) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    async init() {
      try {
        state = { ...state, currentVersion: formatVersion(await deps.getInstalledVersion()) };
      } catch {
        // версия не определилась: покажем пустую
      }
      listeners.forEach((cb) => cb(state));
    },

    // manual = пользователь нажал «Проверить»: тогда видны и «обновлений нет», и ошибки. Фоновая проверка молчит.
    async check(manual = false) {
      if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'downloaded') {
        if (manual) listeners.forEach((cb) => cb(state));
        return;
      }
      if (manual) set({ phase: 'checking' });
      try {
        const found = findLatestApkRelease(await deps.fetchReleases());
        const checkedAt = now();
        if (found && isNewerVersion(found.tag, state.currentVersion)) {
          release = found;
          set({ phase: 'available', version: formatVersion(found.tag), lastChecked: checkedAt });
        } else {
          release = null;
          set({ phase: 'uptodate', lastChecked: checkedAt });
        }
      } catch (e) {
        if (manual) set({ phase: 'error', message: 'Не удалось проверить обновления: ' + messageOf(e, 'нет связи'), lastChecked: now() });
        else if (state.phase === 'checking') set({ phase: 'idle' });
      }
    },

    // Скачивает APK и, как только он скачан, сразу открывает установку
    async download() {
      if (downloadBusy || !release || (state.phase !== 'available' && state.phase !== 'error')) return;
      downloadBusy = true;
      const rel = release;
      const version = formatVersion(rel.tag);
      try {
        // Без разрешения «Установка неизвестных приложений» Android не даст запустить установку: просим сразу, до скачивания
        if (!(await deps.canInstall())) {
          await deps.openInstallSettings();
          set({ phase: 'available', version, message: 'Разрешите Mix устанавливать обновления, вернитесь в приложение и нажмите кнопку ещё раз.' });
          return;
        }
        set({ phase: 'downloading', version, percent: 0, speed: 0 });
        let lastT = now();
        let lastBytes = 0;
        let speed = 0;
        filePath = await deps.download(rel.url, rel.name, (bytes, total) => {
          const t = now();
          if (t - lastT >= 700) {
            const inst = ((bytes - lastBytes) / (t - lastT)) * 1000;
            speed = speed ? speed * 0.6 + inst * 0.4 : inst;
            lastT = t;
            lastBytes = bytes;
          }
          set({ phase: 'downloading', version, percent: total ? Math.min(100, Math.round((bytes / total) * 100)) : 0, speed });
        });
        set({ phase: 'downloaded', version });
        await api.install();
      } catch (e) {
        set({ phase: 'error', version, message: 'Не удалось скачать обновление: ' + messageOf(e, 'ошибка загрузки') });
      } finally {
        downloadBusy = false;
      }
    },

    // Открывает установку уже скачанного файла (после скачивания она запускается сама, это для повторной попытки)
    async install() {
      if (!filePath || state.phase !== 'downloaded') return;
      try {
        if (!(await deps.canInstall())) {
          await deps.openInstallSettings();
          set({ phase: 'downloaded', version: state.version, message: 'Разрешите Mix устанавливать обновления и нажмите «Установить» ещё раз.' });
          return;
        }
        await deps.install(filePath);
        set({ phase: 'downloaded', version: state.version });
      } catch (e) {
        set({ phase: 'downloaded', version: state.version, message: 'Не удалось открыть установку: ' + messageOf(e, 'ошибка') });
      }
    },
  };
  return api;
}
