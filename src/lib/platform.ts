import { Capacitor } from '@capacitor/core';

// Работаем внутри приложения Mix для Android (а не в браузере)
export const isAndroidApp = (): boolean => {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
};
