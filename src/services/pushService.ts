// Push-уведомления. Адрес сервера (push-server/worker.js) лежит в Firestore: app_config/push → url.
// Пока его нет, всё работает по-старому.

import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { isAndroidApp } from '../lib/platform';
import { MixNative } from './androidNative';

let url: Promise<string> | null = null;
export const pushUrl = () =>
  (url ??= getDoc(doc(db, 'app_config', 'push'))
    .then((s) => String(s.data()?.url || ''))
    .then((u) => (u.startsWith('https://') ? u : ''))
    .catch(() => {
      url = null;
      return '';
    }));

// Сообщает серверу о новом сообщении или звонке. Ошибки не мешают отправке.
export async function sendPush(target: { chatId: string; messageId: string } | { callId: string }) {
  try {
    const address = await pushUrl();
    const token = await auth.currentUser?.getIdToken();
    if (!address || !token) return;
    const res = await fetch(address, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(target),
    });
    if (!res.ok) console.warn('push:', res.status, await res.text());
  } catch (e) {
    console.warn('push:', e);
  }
}

// Android: записывает адрес этого телефона в личный раздел пользователя
function deviceRef(uid: string) {
  let id = localStorage.getItem('mix_device');
  if (!id) localStorage.setItem('mix_device', (id = crypto.randomUUID()));
  return doc(db, 'users', uid, 'private', `push_${id}`);
}

export async function registerPush(uid: string): Promise<boolean> {
  if (!isAndroidApp() || !(await pushUrl())) return false;
  try {
    const { token } = await MixNative.pushToken();
    await setDoc(deviceRef(uid), { token });
    await MixNative.setPushUser({ uid });
    return true;
  } catch (e) {
    console.warn('push registration:', e);
    return false;
  }
}

// При выходе из аккаунта уведомления на этот телефон больше не идут
export async function unregisterPush(uid: string) {
  if (!isAndroidApp()) return;
  await Promise.race([
    Promise.all([MixNative.setPushUser({ uid: '' }), deleteDoc(deviceRef(uid))]).catch(console.warn),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
}
