// Чаты под отпечатком. Только Android, настройка этого телефона.
import { MixNative } from '../services/androidNative';
import { isAndroidApp } from './platform';

const KEY = 'mix_locked';
export const lockedChats = (): string[] => JSON.parse(localStorage.getItem(KEY) || '[]');
export const isLocked = (chatId: string) => isAndroidApp() && lockedChats().includes(chatId);

export const authenticate = () => MixNative.authenticate().then(() => true, () => false);

// Включить и снять замок можно только подтвердив отпечаток
export async function toggleLock(chatId: string): Promise<boolean> {
  if (!(await authenticate())) return false;
  const list = lockedChats();
  const next = list.includes(chatId) ? list.filter((id) => id !== chatId) : [...list, chatId];
  localStorage.setItem(KEY, JSON.stringify(next));
  // Уведомления таких чатов показываются без текста
  await MixNative.setLocked({ ids: next.join(',') }).catch(console.warn);
  return true;
}
