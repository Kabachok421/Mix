// Чёрный список: users/{мой uid}/blocks/{uid}. Читает и меняет только владелец,
// запрет писать и звонить проверяют правила Firestore.

import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

const ref = (me: string, other: string) => doc(db, 'users', me, 'blocks', other);

export const watchBlocked = (me: string, other: string, cb: (blocked: boolean) => void) =>
  onSnapshot(ref(me, other), (s) => cb(s.exists()), (e) => console.warn('blocks:', e));

export const setBlocked = (me: string, other: string, blocked: boolean) =>
  blocked ? setDoc(ref(me, other), { createdAt: serverTimestamp() }) : deleteDoc(ref(me, other));
