// Обновление приложения для Android: подключает логику из androidUpdaterCore к настоящей системе
// (проверка версии, сеть GitHub, загрузка файла, окно установки Android).
// Результат выставляется как window.mixUpdater, и экран «Обновления» работает так же, как в приложении Windows.

import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { registerPlugin } from '@capacitor/core';
import { isAndroidApp } from '../lib/platform';
import { GITHUB_REPO } from '../lib/appInfo';
import { createAndroidUpdater } from './androidUpdaterCore';

// Маленький плагин приложения (android-app/ApkInstallerPlugin.java): проверка разрешения и запуск установки APK
interface ApkInstallerPlugin {
  canInstall(): Promise<{ allowed: boolean }>;
  openInstallSettings(): Promise<void>;
  install(options: { path: string }): Promise<void>;
}
const ApkInstaller = registerPlugin<ApkInstallerPlugin>('ApkInstaller');

const CHECK_EVERY_MS = 30 * 60 * 1000;

import { isBeta } from '../lib/beta';

export function installAndroidUpdater() {
  if (!isAndroidApp()) return;

  const core = createAndroidUpdater({
    getInstalledVersion: async () => (await App.getInfo()).version,

    fetchReleases: async () => {
      const beta = isBeta();
      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases${beta ? '?per_page=20' : '/latest'}`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
      const data = await res.json();
      // Поиск APK пропускает пререлизы, поэтому для бета-канала пометку снимаем
      return beta ? data.map((r: object) => ({ ...r, prerelease: false })) : [data];
    },

    download: async (url, fileName, onProgress) => {
      try {
        await Filesystem.deleteFile({ path: fileName, directory: Directory.Cache }); // остаток прошлой попытки
      } catch {
        // файла нет
      }
      const handle = await Filesystem.addListener('progress', (p) => {
        if (p.url === url) onProgress(p.bytes, p.contentLength);
      });
      try {
        await Filesystem.downloadFile({ url, path: fileName, directory: Directory.Cache, progress: true });
      } finally {
        await handle.remove();
      }
      const { uri } = await Filesystem.getUri({ path: fileName, directory: Directory.Cache });
      return uri.replace(/^file:\/\//, '');
    },

    canInstall: async () => (await ApkInstaller.canInstall()).allowed,
    openInstallSettings: () => ApkInstaller.openInstallSettings(),
    install: (path) => ApkInstaller.install({ path }),
  });

  window.mixUpdater = {
    getState: async () => core.getState(),
    onState: (cb) => core.subscribe(cb),
    check: () => void core.check(true),
    download: () => void core.download(),
    restart: () => void core.install(), // «Установить»: открыть установку скачанного файла ещё раз
  };

  // Проверка через несколько секунд после запуска, затем раз в полчаса и каждый раз, когда приложение возвращают на экран
  void core.init().then(() => setTimeout(() => void core.check(false), 5000));
  setInterval(() => void core.check(false), CHECK_EVERY_MS);
  App.addListener('resume', () => void core.check(false));
}
