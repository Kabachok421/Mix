// Удаление своего аккаунта. Отправленные сообщения остаются в чатах собеседников.
import { deleteUser } from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { unregisterPush } from './pushService';

export async function deleteAccount() {
  const user = auth.currentUser;
  if (!user) return;
  // Проверяем до удаления данных: иначе вход удалить не получится, а профиль уже пропадёт
  if (Date.now() - Date.parse(user.metadata.lastSignInTime || '') > 4 * 60_000) {
    throw new Error('Для удаления выйдите из аккаунта, войдите снова и сразу повторите.');
  }
  await unregisterPush(user.uid);
  const account = await getDocs(collection(db, 'users', user.uid, 'private'));
  const code = account.docs.find((d) => d.id === 'account')?.data().friendCode;
  if (code) await deleteDoc(doc(db, 'friendCodes', code));
  for (const d of account.docs) await deleteDoc(d.ref);
  const blocks = await getDocs(collection(db, 'users', user.uid, 'blocks'));
  for (const d of blocks.docs) await deleteDoc(d.ref);
  const chunks = await getDocs(collection(db, 'banners', user.uid, 'chunks'));
  for (const d of chunks.docs) await deleteDoc(d.ref);
  await deleteDoc(doc(db, 'banners', user.uid)).catch(() => {});
  await deleteDoc(doc(db, 'users', user.uid));
  await deleteUser(user);
  localStorage.clear();
  window.location.reload();
}
