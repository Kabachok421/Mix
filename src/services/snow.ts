// Снежки между собеседниками. Документ chats/{чат}/snow/{uid} пишет только его владелец:
//   here, seenAt      — открыт ли у него сейчас этот чат;
//   throwId, size     — последний брошенный им снежок;
//   replyId, caught   — чем кончился снежок, брошенный в него.

import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface SnowDoc {
  here?: boolean;
  seenAt?: number;
  throwId?: string;
  size?: number;
  replyId?: string;
  caught?: boolean;
}

export const writeSnow = (chatId: string, uid: string, data: Omit<SnowDoc, 'seenAt'>) =>
  setDoc(doc(db, 'chats', chatId, 'snow', uid), { ...data, seenAt: serverTimestamp() }, { merge: true }).catch((e) =>
    console.warn('snow write:', e)
  );

// Только свежие данные сервера: сохранённая копия не должна повторно «кидать» старые снежки
export const watchSnow = (chatId: string, uid: string, cb: (d: SnowDoc) => void) =>
  onSnapshot(
    doc(db, 'chats', chatId, 'snow', uid),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache) return;
      const d = snap.data() || {};
      cb({ ...d, seenAt: d.seenAt?.toMillis?.() } as SnowDoc);
    },
    (e) => console.warn('snow watch:', e)
  );
