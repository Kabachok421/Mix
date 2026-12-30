// Связь с android-app/MixNativePlugin.java: системные уведомления и работа в фоне.

import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

type Status = { status: NotificationPermission };

interface MixNativePlugin {
  status(): Promise<Status>;
  ask(): Promise<Status>;
  show(options: { chatId: string; title: string; body: string; sound: boolean }): Promise<void>;
  clear(options: { chatId: string }): Promise<void>;
  startBackground(options?: { call: boolean }): Promise<void>;
  stopBackground(): Promise<void>;
  pushToken(): Promise<{ token: string }>;
  authenticate(): Promise<void>;
  setLocked(options: { ids: string }): Promise<void>;
  addListener(event: 'share', cb: (data: import('./share').Shared) => void): Promise<PluginListenerHandle>;
  setPushUser(options: { uid: string }): Promise<void>;
  addListener(event: 'open', cb: (data: { chatId: string }) => void): Promise<PluginListenerHandle>;
}

export const MixNative = registerPlugin<MixNativePlugin>('MixNative');
