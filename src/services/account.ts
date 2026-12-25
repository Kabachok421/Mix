// Личные данные аккаунта. Почта и код друга не лежат в общем профиле users/{uid}:
//   users/{uid}/private/account  — почта и код, читают только владелец и администратор;
//   friendCodes/{код}            — { uid }, открывается только по точному коду, списком не читается.

import { collection, deleteField, doc, getDocFromServer, getDocsFromServer, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';

export const accountRef = (uid: string) => doc(db, 'users', uid, 'private', 'account');
export const codeRef = (code: string) => doc(db, 'friendCodes', code);
export const isFriendCode = (code: string) => /^[A-Z0-9]{4,16}$/.test(code);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих 0/O и 1/I
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % ALPHABET.length]).join('');

// Создаёт личные данные или переносит их из старого общего профиля. Можно вызывать сколько угодно раз.
export async function ensureAccount(uid: string, email: string | null) {
  const userRef = doc(db, 'users', uid);
  const [userSnap, privateSnap] = await Promise.all([getDocFromServer(userRef), getDocFromServer(accountRef(uid))]);
  if (!userSnap.exists()) return;
  const old = userSnap.data();
  const saved = privateSnap.data();

  let code = String(saved?.friendCode || old.friendCode || newCode());
  let codeSnap = isFriendCode(code) ? await getDocFromServer(codeRef(code)) : null;
  while (!codeSnap || (codeSnap.exists() && codeSnap.data().uid !== uid)) {
    code = newCode();
    codeSnap = await getDocFromServer(codeRef(code));
  }

  const mail = email || saved?.email || old.email || null;
  const legacy = 'email' in old || 'friendCode' in old;
  if (!legacy && codeSnap.exists() && saved?.friendCode === code && saved?.email === mail) return;

  // Всё одной пачкой: старые поля удаляются, только если новые записались
  const batch = writeBatch(db);
  batch.set(accountRef(uid), { email: mail, friendCode: code });
  if (!codeSnap.exists()) batch.set(codeRef(code), { uid });
  if (legacy) batch.update(userRef, { email: deleteField(), friendCode: deleteField() });
  await batch.commit();
}

// Администратор переносит данные сразу у всех, в том числе у тех, кто ещё не обновил приложение
export async function migrateAllAccounts() {
  const users = await getDocsFromServer(collection(db, 'users'));
  for (const u of users.docs) {
    const data = u.data();
    if ('email' in data || 'friendCode' in data) await ensureAccount(u.id, data.email || null).catch(console.warn);
  }
}
