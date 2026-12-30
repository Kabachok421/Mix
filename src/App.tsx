import { useState, useEffect, useRef } from 'react';
import { useAuth } from './hooks/useAuth';
import { useTheme } from './hooks/useTheme';
import Login from './components/Login';
import ChatList from './components/ChatList';
import { watchTurn } from './lib/iceServers';
import { isSaved, watchMuted } from './services/features';
import './lib/beta';
import { ChatGate } from './components/ChatGate';
import { ForwardDialog } from './components/ChatExtras';
import { sendTo, watchShared, type Shared } from './services/share';
import { registerPush } from './services/pushService';
import { Snow } from './components/Snow';
import { NetworkTitle } from './components/NetworkTitle';
import { watchConnection } from './hooks/useConnection';
import ChatWindow from './components/ChatWindow';
import UserSearch from './components/UserSearch';
import SetupProfile from './components/SetupProfile';
import AdminPanel from './components/AdminPanel';
import { CreateGroupModal } from './components/CreateGroupModal';
import { ChangelogModal } from './components/ChangelogModal';
import { LogOut, MessageSquare, Settings, User as UserIcon, Moon, Sun, X, Shield, Bell, Users, Plus, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from './lib/utils';

import { Avatar } from './components/Avatar';
import { CallManager } from './components/CallManager';
import { UserName } from './components/UserName';
import { InAppNotificationToast } from './components/InAppNotificationToast';
import { NotificationSettings } from './components/NotificationSettings';
import SettingsPanel from './components/SettingsPanel';
import { MiniProfile, MiniProfileTab } from './components/MiniProfile';
import { useUpdater } from './hooks/useUpdater';
import { AndroidUpdatePrompt } from './components/AndroidUpdatePrompt';
import { notificationService } from './services/notificationService';
import { chatService } from './services/chatService';
import { UserProfile } from './types';

export default function App() {
  const { user, profile, loading, isOffline, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const updater = useUpdater();
  // Есть новая версия или она уже скачана: показываем точку на шестерёнке
  const updateReady = updater.state?.phase === 'available' || updater.state?.phase === 'downloaded';
  // Версия установленного приложения (в браузере её нет, и номер нигде не показывается)
  const installedVersionLabel = updater.state?.currentVersion ? `Mix ${updater.state.currentVersion}` : undefined;
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<MiniProfileTab | undefined>(undefined);
  const [showMiniProfile, setShowMiniProfile] = useState(false);
  const profileBarRef = useRef<HTMLDivElement>(null);
  const openSettings = (tab?: MiniProfileTab) => {
    setSettingsTab(tab);
    setShowSettings(true);
  };
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<'profile' | 'admin'>('profile');
  const [showChangelog, setShowChangelog] = useState(false);
  
  const isAdmin = user?.email === 'kko593764@gmail.com';

  const lastKnownTimestampsRef = useRef<Record<string, number>>({});
  const isInitialLoadRef = useRef(true);
  const startedAtRef = useRef(Date.now());
  const userProfilesCacheRef = useRef<Record<string, UserProfile>>({});

  // When activeChatId changes or window gets focus, clear title flashing
  useEffect(() => {
    notificationService.clearTitleFlash();
    if (activeChatId) notificationService.clearSystemNotification(activeChatId);
  }, [activeChatId]);

  useEffect(() => (user?.uid ? watchConnection(user.uid) : undefined), [user?.uid]);
  useEffect(() => (user?.uid ? watchTurn() : undefined), [user?.uid]);
  const [shared, setShared] = useState<Shared | null>(null);
  useEffect(() => watchShared(setShared), []);
  useEffect(() => (user?.uid ? watchMuted(user.uid, (ids) => (notificationService.muted = ids)) : undefined), [user?.uid]);

  // Android: фоновая работа, пока пользователь вошёл в аккаунт
  useEffect(() => {
    if (!user?.uid) return;
    const stop = notificationService.startAndroidSession((id) => setActiveChatId(id));
    void registerPush(user.uid).then((active) => notificationService.setPushActive(active));
    return stop;
  }, [user?.uid]);

  // Global listener for incoming messages to trigger notifications
  useEffect(() => {
    if (!user) return;

    const unsubscribeChats = chatService.subscribeToChats(user.uid, (chats) => {
      if (isInitialLoadRef.current) {
        // Record existing timestamps so we don't notify for past messages
        chats.forEach(c => {
          if (c.updatedAt) {
            lastKnownTimestampsRef.current[c.id] = c.updatedAt.toMillis();
          }
        });
        isInitialLoadRef.current = false;
        return;
      }

      for (const chat of chats) {
        const chatTime = chat.updatedAt ? chat.updatedAt.toMillis() : 0;
        const prevTime = lastKnownTimestampsRef.current[chat.id] || 0;

        // Первый снимок может прийти из сохранённой копии: о сообщениях, пришедших до запуска, не уведомляем
        if (chatTime > prevTime && chatTime > startedAtRef.current - 60_000) {
          lastKnownTimestampsRef.current[chat.id] = chatTime;

          // Check if this was sent by someone else
          if (chat.lastMessageSenderId && chat.lastMessageSenderId !== user.uid) {
            const isGroupChat = chat.isGroup;
            let senderName = chat.lastMessageSenderName || 'Собеседник';
            let senderAvatar: string | undefined = undefined;

            if (isGroupChat) {
              senderName = chat.groupName 
                ? `${chat.lastMessageSenderName ? `${chat.lastMessageSenderName} в «${chat.groupName}»` : chat.groupName}`
                : (chat.lastMessageSenderName || 'Группа');
            } else {
              const otherUserId = chat.participantIds.find(id => id !== user.uid);
              const cachedProfile = otherUserId ? userProfilesCacheRef.current[otherUserId] : null;
              senderName = chat.lastMessageSenderName || cachedProfile?.displayName || cachedProfile?.username || 'Собеседник';
              senderAvatar = cachedProfile?.photoURL;

              if (otherUserId && !cachedProfile) {
                chatService.getUserProfile(otherUserId).then(p => {
                  if (p) userProfilesCacheRef.current[otherUserId] = p;
                }).catch(() => {});
              }
            }

            const text = chat.lastMessage || 'Новое сообщение';

            notificationService.notifyNewMessage({
              chatId: chat.id,
              senderName,
              senderAvatar,
              text,
              isCurrentChatActive: activeChatId === chat.id,
              onOpenChat: (id) => setActiveChatId(id)
            });
          }
        }
      }
    });

    return () => {
      unsubscribeChats();
    };
  }, [user, activeChatId]);

  if (loading) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center bg-[#f5f5f0] dark:bg-[#0a0a0a] transition-colors duration-500">
        {isOffline && (
          <motion.p 
            initial={{ opacity: 0, y: 5 }} 
            animate={{ opacity: 1, y: 0 }} 
            className="mt-6 text-sm text-[#5A5A40] dark:text-[#A0A080] max-w-[200px] text-center font-medium"
          >
            Подключение к серверу...
          </motion.p>
        )}
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  if (!profile || !profile.username) {
    return (
      <div className="fixed inset-0 flex bg-[#f5f5f0] dark:bg-[#050505] p-0 sm:p-4 transition-colors duration-500 font-sans">
        <SetupProfile />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 flex bg-[#f5f5f0] dark:bg-[#050505] overflow-hidden p-0 sm:p-4 transition-colors duration-500 font-sans">
      <CallManager />
      <InAppNotificationToast onOpenChat={(chatId) => setActiveChatId(chatId)} />
      <div className="flex-1 min-w-0 flex max-w-6xl mx-auto w-full bg-white dark:bg-[#111111] sm:rounded-[32px] shadow-[0_20px_50px_rgba(0,0,0,0.1)] dark:shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden border border-[#e5e5e0] dark:border-[#222] transition-colors relative">
        
        {/* Sidebar */}
        <aside className={cn(
          "mix-sidebar w-full sm:w-[300px] flex-col border-r border-gray-100 dark:border-[#222] h-full relative z-20",
          activeChatId ? "hidden sm:flex" : "flex"
        )}>
          <div className="p-6 flex items-center justify-between">
            <h1 className="text-xl font-serif text-[#1a1a1a] dark:text-white min-w-0 overflow-hidden leading-9"><NetworkTitle>Mix</NetworkTitle></h1>
            <div className="flex items-center gap-1.5">
               <button 
                  onClick={() => setShowCreateGroup(true)}
                  className="p-2 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-500 dark:text-gray-400 active:scale-95 flex items-center justify-center hover:text-blue-500 dark:hover:text-blue-400"
                  title="Создать группу"
               >
                <Users className="w-5 h-5" />
              </button>
               <button 
                  onClick={() => openSettings()}
                  className="relative p-2 hover:bg-gray-100 dark:hover:bg-[#222] rounded-full transition-colors text-gray-500 dark:text-gray-400 active:scale-95"
                  title={updateReady ? 'Настройки: есть обновление' : 'Настройки'}
               >
                <Settings className="w-5 h-5" />
                {updateReady && (
                  <span className="absolute top-1.5 right-1.5 flex w-2.5 h-2.5" aria-label="Есть обновление">
                    <span className="absolute inline-flex w-full h-full rounded-full bg-blue-500 opacity-60 animate-ping" />
                    <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-blue-500" />
                  </span>
                )}
              </button>
            </div>
          </div>

          <UserSearch 
            onStartChat={(chatId) => setActiveChatId(chatId)} 
            onCreateGroup={() => setShowCreateGroup(true)}
          />
          
          <ChatList 
            onSelectChat={(chatId) => setActiveChatId(chatId)} 
            activeChatId={activeChatId} 
          />

          {/* Profile Bar */}
          <div className="p-3 bg-gray-50/50 dark:bg-[#181818]/50 border-t border-gray-100 dark:border-[#222] mt-auto">
            <div 
              ref={profileBarRef}
              className={cn(
                "flex items-center gap-3 cursor-pointer group min-w-0 w-full px-3 py-2.5 rounded-2xl border border-transparent transition-all",
                "hover:border-gray-300 dark:hover:border-[#444] hover:bg-white dark:hover:bg-[#222] hover:shadow-sm",
                showMiniProfile && "border-gray-300 dark:border-[#444] bg-white dark:bg-[#222] shadow-sm"
              )}
              onClick={() => setShowMiniProfile((v) => !v)}
              role="button"
              aria-haspopup="dialog"
              aria-expanded={showMiniProfile}
            >
              <Avatar 
                src={profile?.photoURL} 
                className="w-9 h-9 shrink-0 border border-white dark:border-[#333] shadow-sm" 
              />
              <div className="text-left overflow-hidden">
                <p className="text-sm font-medium text-[#1a1a1a] dark:text-white truncate">
                  <UserName user={profile || user} fallback={user.displayName} />
                </p>
                <p className="text-[10px] text-gray-400 dark:text-gray-500 truncate">@{profile?.username}</p>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className={cn(
          "flex-1 min-w-0 flex-col h-full bg-[#fafafa] dark:bg-[#0d0d0d]",
          activeChatId ? "flex" : "hidden sm:flex"
        )}>
          {activeChatId ? (
            <ChatGate key={activeChatId} chatId={activeChatId} onClose={() => setActiveChatId(null)}>
              <ChatWindow chatId={activeChatId} onClose={() => setActiveChatId(null)} />
            </ChatGate>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center text-gray-400 dark:text-gray-500 bg-white dark:bg-[#0d0d0d]">
              <motion.div 
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.8, ease: "easeOut" }}
                className="w-24 h-24 bg-[#f5f5f0] dark:bg-[#1a1a1a] rounded-full flex items-center justify-center mb-6 shadow-inner"
              >
                <MessageSquare className="w-12 h-12 text-[#5A5A40]/30 dark:text-[#A0A080]/20" />
              </motion.div>
              <h2 className="text-2xl font-serif text-[#1a1a1a] dark:text-white mb-2">Выберите чат</h2>
              <p className="max-w-xs text-sm font-light italic leading-loose opacity-70">
                Начните общение прямо сейчас. Найдите друзей в поиске или выберите существующий диалог слева.
              </p>
              <div className="mt-8 flex gap-2">
                <div className="w-1 h-1 rounded-full bg-[#5A5A40]/20 dark:bg-[#A0A080]/30 animate-pulse" />
                <div className="w-1 h-1 rounded-full bg-[#5A5A40]/20 dark:bg-[#A0A080]/30 animate-pulse delay-75" />
                <div className="w-1 h-1 rounded-full bg-[#5A5A40]/20 dark:bg-[#A0A080]/30 animate-pulse delay-150" />
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSettings(false)}
              className="fixed inset-0 bg-black/25 dark:bg-black/45 z-[100]"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[95%] max-w-sm md:max-w-4xl max-h-[90vh] flex flex-col glass-panel rounded-[32px] z-[101] overflow-hidden max-md:w-full max-md:max-w-none max-md:max-h-none max-md:rounded-none"
            >
              <SettingsPanel
                theme={theme}
                setTheme={setTheme}
                isAdmin={isAdmin}
                onClose={() => setShowSettings(false)}
                onOpenChangelog={() => setShowChangelog(true)}
                initialTab={settingsTab}
              />
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <AndroidUpdatePrompt />
      {shared && (
        <ForwardDialog
          title="Отправить в…"
          uid={user.uid}
          onClose={() => setShared(null)}
          onPick={(id) => {
            sendTo(id, shared);
            setShared(null);
            // Если этот чат уже открыт, он откроется заново и заберёт присланное
            setActiveChatId(null);
            setTimeout(() => setActiveChatId(id), 0);
          }}
        />
      )}
      <Snow
        key={activeChatId || 'none'}
        chatId={activeChatId || undefined}
        myId={user.uid}
        paused={showSettings || showCreateGroup || showChangelog || showMiniProfile}
        peerId={activeChatId && !activeChatId.startsWith('group_') && !isSaved(activeChatId) ? activeChatId.split('_').find((id) => id !== user.uid) : null}
      />

      <AnimatePresence>
        {showMiniProfile && profileBarRef.current && (
          <MiniProfile
            anchor={profileBarRef.current}
            profile={profile}
            fallbackName={user.displayName}
            onClose={() => setShowMiniProfile(false)}
            onOpenSettings={openSettings}
            onLogout={logout}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showCreateGroup && (
          <CreateGroupModal
            onClose={() => setShowCreateGroup(false)}
            onGroupCreated={(newChatId) => {
              setActiveChatId(newChatId);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showChangelog && (
          <ChangelogModal
            isOpen={showChangelog}
            onClose={() => setShowChangelog(false)}
            appVersionName={installedVersionLabel}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
