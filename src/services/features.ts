// Реакции, отключение уведомлений, черновики, «Избранное» и пересылка.

import { arrayRemove, arrayUnion, deleteField, doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Message } from '../types';
import { chatService } from './chatService';

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

export const toggleReaction = (chatId: string, msg: Message, uid: string, emoji: string) =>
  updateDoc(doc(db, 'chats', chatId, 'messages', msg.id), {
    [`reactions.${uid}`]: msg.reactions?.[uid] === emoji ? deleteField() : emoji,
  });

// Список лежит в личном разделе: его же читает push-сервер
const mutedRef = (uid: string) => doc(db, 'users', uid, 'private', 'muted');
export const watchMuted = (uid: string, cb: (ids: Set<string>) => void) =>
  onSnapshot(mutedRef(uid), (s) => cb(new Set<string>(s.data()?.ids || [])), (e) => console.warn('muted:', e));
export const setMuted = (uid: string, chatId: string, muted: boolean) =>
  setDoc(mutedRef(uid), { ids: muted ? arrayUnion(chatId) : arrayRemove(chatId) }, { merge: true });

const draftKey = (uid: string, chatId: string) => `mix_draft_${uid}_${chatId}`;
export const getDraft = (uid: string, chatId: string) => localStorage.getItem(draftKey(uid, chatId)) || '';
export const setDraft = (uid: string, chatId: string, text: string) =>
  text.trim() ? localStorage.setItem(draftKey(uid, chatId), text) : localStorage.removeItem(draftKey(uid, chatId));

// Дефис, а не «_»: по «_» id личных чатов делится на участников
export const isSaved = (chatId: string) => chatId.startsWith('saved-');
export async function openSaved(uid: string) {
  const id = `saved-${uid}`;
  const ref = doc(db, 'chats', id);
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { participantIds: [uid], updatedAt: serverTimestamp(), lastMessage: '' });
  return id;
}

// Возвращает, сколько сообщений переслать нельзя: прямые файлы лежат только на устройстве отправителя
export async function forwardMessages(chatId: string, uid: string, name: string, messages: Message[]) {
  let skipped = 0;
  for (const m of messages) {
    if (m.p2p || m.type === 'system') {
      skipped++;
      continue;
    }
    const { type, text, url, thumbnail, fileName, fileSize, duration, mimeType } = m;
    await chatService.sendMessage(chatId, uid, name, {
      type, text, url, thumbnail, fileName, fileSize, duration, mimeType,
      forwardedFrom: m.forwardedFrom || m.senderName,
    });
  }
  return skipped;
}

// Закреплённые и архивные чаты: личная настройка, общая для всех устройств
export interface ChatPrefs { pinned: string[]; archived: string[] }
const prefsRef = (uid: string) => doc(db, 'users', uid, 'private', 'chatPrefs');
export const watchPrefs = (uid: string, cb: (p: ChatPrefs) => void) =>
  onSnapshot(prefsRef(uid), (s) => cb({ pinned: s.data()?.pinned || [], archived: s.data()?.archived || [] }), (e) => console.warn('prefs:', e));
export const togglePref = (uid: string, key: keyof ChatPrefs, chatId: string, on: boolean) =>
  setDoc(prefsRef(uid), { [key]: on ? arrayUnion(chatId) : arrayRemove(chatId) }, { merge: true });
