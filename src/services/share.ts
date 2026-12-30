// «Поделиться в Mix»: файлы и текст из других приложений Android.
import { Capacitor } from '@capacitor/core';
import { isAndroidApp } from '../lib/platform';
import { MixNative } from './androidNative';

export interface Shared { text: string; files: { path: string; name: string; type: string }[] }

export function watchShared(cb: (s: Shared) => void): () => void {
  if (!isAndroidApp()) return () => {};
  const listener = MixNative.addListener('share', cb);
  return () => void listener.then((h) => h.remove());
}

// Ждёт, пока откроется выбранный чат
let waiting: { chatId: string; shared: Shared } | null = null;
export const sendTo = (chatId: string, shared: Shared) => (waiting = { chatId, shared });

export async function takeShared(chatId: string): Promise<{ text: string; files: File[] } | null> {
  if (waiting?.chatId !== chatId) return null;
  const { shared } = waiting;
  waiting = null;
  const files = await Promise.all(
    shared.files.map(async (f) => new File([await (await fetch(Capacitor.convertFileSrc(f.path))).blob()], f.name, { type: f.type }))
  );
  return { text: shared.text, files };
}
