// Состояние связи с сервером, как в шапке Telegram: ожидание сети, соединение, обновление.

import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';

export type Connection = 'online' | 'waiting' | 'connecting' | 'updating';

let state: Connection = 'online';
const listeners = new Set<(s: Connection) => void>();

function set(next: Connection) {
  state = next;
  // Пока связи нет, аватарки размыты (см. index.css)
  document.documentElement.classList.toggle('net-offline', next === 'waiting' || next === 'connecting');
  listeners.forEach((cb) => cb(next));
}

// Вызывается один раз после входа в аккаунт. Возвращает отмену.
export function watchConnection(uid: string): () => void {
  let fromCache = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const update = () => {
    clearTimeout(timer);
    if (!navigator.onLine) {
      set('waiting');
    } else if (fromCache) {
      // Короткая задержка, чтобы надпись не мигала при обычном запуске
      if (state !== 'online') set('connecting');
      else timer = setTimeout(() => set('connecting'), 800);
    } else if (state === 'waiting' || state === 'connecting') {
      set('updating');
      timer = setTimeout(() => set('online'), 1500);
    } else {
      set('online');
    }
  };

  // Данные «из сохранённой копии» означают, что сервер сейчас недоступен, даже если Wi‑Fi подключён
  const unsubscribe = onSnapshot(
    doc(db, 'users', uid),
    { includeMetadataChanges: true },
    (snap) => {
      fromCache = snap.metadata.fromCache;
      update();
    },
    () => {}
  );
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();

  return () => {
    clearTimeout(timer);
    unsubscribe();
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
    set('online');
  };
}

export function useConnection(): Connection {
  const [value, setValue] = useState(state);
  useEffect(() => {
    listeners.add(setValue);
    setValue(state);
    return () => void listeners.delete(setValue);
  }, []);
  return value;
}
