// Серверы для установки прямого соединения. По умолчанию бесплатные STUN от Google: они помогают, когда оба
// устройства за обычным роутером. Если прямое соединение не получается (мобильный интернет, строгие роутеры),
// нужен ретранслятор TURN. Его можно подключить при сборке переменными окружения:
//   VITE_ICE_SERVERS = [{"urls":"turn:turn.example.com:3478","username":"...","credential":"..."}]
//   или без пересборки: документ app_config/turn в Firestore с полями urls, username, credential.
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';

let turn: RTCIceServer[] = [];

// Адреса через запятую. Без «turn:» добавляются оба варианта: обычный и по TCP (для сетей, где UDP закрыт).
export function parseTurn(data: { urls?: unknown; username?: unknown; credential?: unknown } | undefined): RTCIceServer[] {
  const urls = String(data?.urls || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
    .flatMap((u) => (/^turns?:/.test(u) ? [u] : [`turn:${u}`, `turn:${u}?transport=tcp`]));
  const username = String(data?.username || '').trim();
  const credential = String(data?.credential || '').trim();
  return urls.length && username && credential ? [{ urls, username, credential }] : [];
}

// Вызывается после входа в аккаунт. Возвращает отмену.
export function watchTurn(): () => void {
  return onSnapshot(
    doc(db, 'app_config', 'turn'),
    (snap) => (turn = parseTurn(snap.data())),
    (e) => console.warn('turn settings:', e)
  );
}

const DEFAULT_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

export function getIceServers(): RTCIceServer[] {
  try {
    const raw = (import.meta as any).env?.VITE_ICE_SERVERS;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return [...parsed, ...DEFAULT_ICE, ...turn];
    }
  } catch {
    console.warn('VITE_ICE_SERVERS содержит некорректный JSON, используются серверы по умолчанию');
  }
  return [...DEFAULT_ICE, ...turn];
}
