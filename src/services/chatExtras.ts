// Закреплённые сообщения (общие для группы) и «удалённые у себя» (личные).

import { arrayUnion, collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface Pin {
  id: string; // id сообщения
  text: string;
  senderName: string;
  messageTime: number;
}

export const watchPins = (chatId: string, cb: (pins: Pin[]) => void) =>
  onSnapshot(
    collection(db, 'chats', chatId, 'pins'),
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Pin).sort((a, b) => a.messageTime - b.messageTime)),
    (e) => console.warn('pins:', e)
  );

export const pinMessage = (chatId: string, uid: string, pin: Pin) =>
  setDoc(doc(db, 'chats', chatId, 'pins', pin.id), {
    pinnedBy: uid,
    pinnedAt: serverTimestamp(),
    text: pin.text.slice(0, 200),
    senderName: pin.senderName.slice(0, 100),
    messageTime: pin.messageTime,
  });

export const unpinMessage = (chatId: string, messageId: string) => deleteDoc(doc(db, 'chats', chatId, 'pins', messageId));

// Список лежит в личном разделе пользователя: собеседник его не видит, а другие ваши устройства получают
const hiddenRef = (uid: string, chatId: string) => doc(db, 'users', uid, 'private', `hidden_${chatId}`);

export const watchHidden = (uid: string, chatId: string, cb: (ids: Set<string>) => void) =>
  onSnapshot(
    hiddenRef(uid, chatId),
    (snap) => cb(new Set<string>(snap.data()?.ids || [])),
    (e) => console.warn('hidden:', e)
  );

export const hideMessages = (uid: string, chatId: string, ids: string[]) =>
  setDoc(hiddenRef(uid, chatId), { ids: arrayUnion(...ids) }, { merge: true });
