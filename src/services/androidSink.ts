// Приложение для Android: файл пишется кусками прямо на телефон, в «Документы/Mix», и не держится в памяти.

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { TransferError } from './p2pCore';
import type { DownloadSink } from './fileSink';

const FOLDER = 'Mix';
const FLUSH_BYTES = 1024 * 1024; // каждый вызов системы дорогой, поэтому пишем порциями по 1 МБ
const directory = Directory.Documents;

function toBase64(parts: ArrayBuffer[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob(parts));
  });
}

// «фото.jpg», «фото (1).jpg» ...: существующие файлы не перезаписываем
async function freePath(fileName: string): Promise<string> {
  const safe = fileName.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '') || 'file';
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  for (let i = 0; i < 1000; i++) {
    const path = `${FOLDER}/${base}${i ? ` (${i})` : ''}${ext}`;
    try {
      await Filesystem.stat({ path, directory });
    } catch {
      return path;
    }
  }
  return `${FOLDER}/${base} (${Date.now()})${ext}`;
}

export async function createAndroidSink(fileName: string): Promise<DownloadSink> {
  let path: string;
  try {
    // Разрешение спрашивается только на Android 10 и старше
    const perm = await Filesystem.requestPermissions();
    if (perm.publicStorage === 'denied') throw new Error('нет разрешения на файлы');
    path = await freePath(fileName);
    await Filesystem.writeFile({ path, directory, data: '', recursive: true });
  } catch (err) {
    console.warn('Android sink failed:', err);
    throw new TransferError('Не удалось создать файл на телефоне. Проверьте разрешение на доступ к файлам.', 'sink');
  }

  let received = 0;
  let pending: ArrayBuffer[] = [];
  let pendingBytes = 0;
  let aborted = false;
  let queue: Promise<void> = Promise.resolve(); // записи идут строго по очереди

  const flush = () => {
    const parts = pending;
    pending = [];
    pendingBytes = 0;
    queue = queue.then(async () => {
      if (aborted || !parts.length) return;
      await Filesystem.appendFile({ path, directory, data: await toBase64(parts) });
    });
    return queue;
  };

  const sink: DownloadSink = {
    kind: 'android',
    get received() {
      return received;
    },
    async write(chunk) {
      pending.push(chunk);
      pendingBytes += chunk.byteLength;
      received += chunk.byteLength;
      if (pendingBytes >= FLUSH_BYTES) await flush();
    },
    async close() {
      await flush();
      try {
        const { uri } = await Filesystem.getUri({ path, directory });
        sink.previewUrl = Capacitor.convertFileSrc(uri);
      } catch {
        // без предпросмотра
      }
      return null;
    },
    async abort() {
      aborted = true;
      pending = [];
      await queue.catch(() => {});
      await Filesystem.deleteFile({ path, directory }).catch(() => {});
    },
  };
  return sink;
}
