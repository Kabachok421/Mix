import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User, signInWithPopup, signInWithCredential, GoogleAuthProvider, signOut } from 'firebase/auth';
import { auth, googleProvider, db } from '../lib/firebase';
import { doc, setDoc, serverTimestamp, getDoc, onSnapshot, terminate, clearIndexedDbPersistence } from 'firebase/firestore';
import { UserProfile } from '../types';
import { unregisterPush } from '../services/pushService';
import { accountRef, ensureAccount, migrateAllAccounts } from '../services/account';
import { p2p } from '../services/p2pFirestore';
import { isAndroidApp } from '../lib/platform';

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  isOffline: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);

  // Global fallback to show offline warning and prevent absolute hang
  useEffect(() => {
    const fallbackTimeoutId = setTimeout(() => {
      if (loading) {
        setIsOffline(true);
        // Force stop loading after a longer delay so user is not stuck forever
        setTimeout(() => setLoading(false), 3000);
      }
    }, 4000); 
    return () => clearTimeout(fallbackTimeoutId);
  }, [loading]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setUser(user);
        
        try {
          // Sync minimal user details if not exists
          const userRef = doc(db, 'users', user.uid);
          // We don't await getDoc here to block onSnapshot, we just let it fetch
          getDoc(userRef).then(async docSnap => {
            if (!docSnap.exists()) {
              await setDoc(userRef, {
                uid: user.uid,
                displayName: user.displayName || 'Anonymous',
                photoURL: user.photoURL || '',
                lastSeen: serverTimestamp(),
                status: 'online',
                username: ''
              });
            } else {
              await setDoc(userRef, { status: 'online', lastSeen: serverTimestamp() }, { merge: true });
            }
            await ensureAccount(user.uid, user.email);
            if (user.email === 'kko593764@gmail.com') await migrateAllAccounts();
          }).catch(err => {
            console.error("Failed to sync user details:", err);
          });
        } catch (error: any) {
             console.error("Firestore error in useAuth:", error);
        }
      } else {
        setUser(null);
        setProfile(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    
    // Subscribe to profile changes
    const userRef = doc(db, 'users', user.uid);
    // Код друга хранится отдельно: добавляем его к своему профилю
    const unsubscribeAccount = onSnapshot(accountRef(user.uid), (snap) => {
      const friendCode = snap.data()?.friendCode;
      accountCode = friendCode;
      if (friendCode) setProfile((p) => (p ? { ...p, friendCode } : p));
    }, (error) => console.warn('Account snapshot error:', error));
    let accountCode: string | undefined;
    const unsubscribeProfile = onSnapshot(userRef, (doc) => {
      if (doc.exists()) {
        setProfile({ uid: doc.id, ...doc.data(), ...(accountCode ? { friendCode: accountCode } : {}) } as UserProfile);
      } else {
        setProfile(null); 
      }
      setLoading(false);
      setIsOffline(false);
    }, (error) => {
      console.error("Profile snapshot error:", error);
      setIsOffline(true);
    });

    // --- Статус «в сети» с минимумом записей в Firestore ---
    // Лимит бесплатного плана: 20 000 записей в сутки на весь проект, поэтому:
    //  - «в сети» пишем не чаще раза в 4 минуты (раньше каждые 45 секунд);
    //  - пока нет действий мыши и клавиатуры 30 минут, запись прекращается (Mix в трее ночью ничего не пишет);
    //  - сворачивание вкладки не пишет сразу: ждём минуту, вдруг пользователь вернётся;
    //  - «не в сети» пишем один раз при выходе и только если до этого писали «в сети».
    const HEARTBEAT_MS = 4 * 60 * 1000;
    const IDLE_MS = 30 * 60 * 1000;
    const MIN_GAP_MS = 60 * 1000;
    const HIDDEN_GRACE_MS = 60 * 1000;

    let lastStatus: 'online' | 'offline' | null = null;
    let lastWrite = 0;
    let lastActivity = Date.now();
    let hiddenTimer: ReturnType<typeof setTimeout> | null = null;

    const writePresence = (status: 'online' | 'offline') => {
      const now = Date.now();
      if (status === 'offline' && lastStatus !== 'online') return; // нечего менять
      if (status === 'online' && lastStatus === 'online' && now - lastWrite < MIN_GAP_MS) return; // слишком часто
      lastStatus = status;
      lastWrite = now;
      setDoc(userRef, { status, lastSeen: serverTimestamp() }, { merge: true }).catch(console.error);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (hiddenTimer) {
          clearTimeout(hiddenTimer);
          hiddenTimer = null;
        }
        lastActivity = Date.now();
        writePresence('online');
      } else if (!hiddenTimer) {
        hiddenTimer = setTimeout(() => {
          hiddenTimer = null;
          if (document.visibilityState !== 'visible') writePresence('offline');
        }, HIDDEN_GRACE_MS);
      }
    };

    // Любое действие пользователя: запоминаем время и, если пауза была долгой, сразу отмечаемся «в сети»
    const handleActivity = () => {
      const now = Date.now();
      lastActivity = now;
      if (document.visibilityState === 'visible' && now - lastWrite > HEARTBEAT_MS) writePresence('online');
    };

    const pingInterval = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivity < IDLE_MS) {
        writePresence('online');
      }
    }, HEARTBEAT_MS);

    const handleBeforeUnload = () => writePresence('offline');

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    activityEvents.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));

    // Сразу после входа отмечаемся «в сети»
    if (document.visibilityState === 'visible') writePresence('online');

    return () => {
      unsubscribeProfile();
      unsubscribeAccount();
      clearInterval(pingInterval);
      if (hiddenTimer) clearTimeout(hiddenTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      activityEvents.forEach((ev) => window.removeEventListener(ev, handleActivity));
      handleBeforeUnload();
    };
  }, [user?.uid]);

  const login = async () => {
    try {
      if (isAndroidApp()) {
        // Google не разрешает вход внутри окна приложения, поэтому в Android вход делает сама система,
        // а полученный токен передаём в Firebase
        const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication');
        const result = await FirebaseAuthentication.signInWithGoogle();
        const idToken = result.credential?.idToken;
        if (!idToken) throw new Error('Google не вернул данные для входа');
        await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
        return;
      }
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error('Login error:', error);
      throw error; // Rethrow to let the UI handle it
    }
  };

  const logout = async () => {
    p2p.host.stopAll(); // после выхода файлы больше никому не раздаются
    if (user) {
      const userRef = doc(db, 'users', user.uid);
      // Без интернета запись не подтвердится, поэтому выход не ждёт её дольше двух секунд
      await Promise.race([
        setDoc(userRef, { status: 'offline', lastSeen: serverTimestamp() }, { merge: true }).catch(console.warn),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    if (auth.currentUser) await unregisterPush(auth.currentUser.uid);
    await signOut(auth);
    // Стираем сохранённую переписку: следующий вошедший на этом устройстве не должен её получить
    try {
      await terminate(db);
      await clearIndexedDbPersistence(db);
    } catch (e) {
      console.warn('Не удалось очистить сохранённые данные:', e);
    }
    window.location.reload();
  };

  return (
    <AuthContext.Provider value={{ user, profile, loading, isOffline, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
