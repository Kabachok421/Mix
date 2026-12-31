import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { chatService } from '../services/chatService';
import { Chat, UserProfile } from '../types';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '../lib/utils';
import { UserName } from './UserName';
import { format } from 'date-fns';
import { ru } from 'date-fns/locale';

interface ChatListProps {
  onSelectChat: (chatId: string) => void;
  activeChatId: string | null;
}

import { Avatar } from './Avatar';
import { UserStatus } from './UserStatus';
import ChatListItem from './ChatListItem';
import { SwipeRow } from './SwipeRow';
import { ArchiveBox, Bookmark, IconRow } from './ListIcons';
import { ArrowLeft } from 'lucide-react';
import { MessageContextMenu } from './ContextMenu';
import { isSaved, openSaved, togglePref, watchPrefs, type ChatPrefs } from '../services/features';
import { NotificationPromptBanner } from './NotificationPromptBanner';

export default function ChatList({ onSelectChat, activeChatId }: ChatListProps) {
  const { user } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [prefs, setPrefs] = useState<ChatPrefs>({ pinned: [], archived: [] });
  const [showArchive, setShowArchive] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  useEffect(() => (user ? watchPrefs(user.uid, setPrefs) : undefined), [user]);
  const [undo, setUndo] = useState<{ id: string; on: boolean } | null>(null);
  const archive = (id: string, on: boolean, offerUndo = true) => {
    if (!user) return;
    togglePref(user.uid, 'archived', id, on).catch(console.warn);
    setUndo(offerUndo ? { id, on } : null);
  };
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 4000);
    return () => clearTimeout(t);
  }, [undo]);
  const [savedPlay, setSavedPlay] = useState(0);
  const [archivePlay, setArchivePlay] = useState(0);
  const archivedCount = chats.filter((c) => !isSaved(c.id) && prefs.archived.includes(c.id)).length;
  const shown = chats
    .filter((c) => !isSaved(c.id) && prefs.archived.includes(c.id) === showArchive)
    .sort((a, b) => Number(prefs.pinned.includes(b.id)) - Number(prefs.pinned.includes(a.id)));
  const [participantsMap, setParticipantsMap] = useState<Record<string, UserProfile>>({});

  useEffect(() => {
    if (!user) return;

    const unsubscribeMap: Record<string, () => void> = {};

    const unsubscribeChats = chatService.subscribeToChats(user.uid, (newChats) => {
      setChats(newChats);
      
      // Subscribe to participant profiles for non-group chats
      for (const chat of newChats) {
        if (!chat.isGroup) {
          const otherUserId = chat.participantIds.find(id => id !== user.uid);
          if (otherUserId && !unsubscribeMap[otherUserId]) {
            unsubscribeMap[otherUserId] = chatService.subscribeToUserProfile(otherUserId, (profile) => {
              if (profile) {
                setParticipantsMap(prev => ({ ...prev, [otherUserId]: profile }));
              }
            });
          }
        }
      }
    });

    return () => {
      unsubscribeChats();
      Object.values(unsubscribeMap).forEach(unsub => unsub());
    };
  }, [user]);

  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col">
      <NotificationPromptBanner />
      {undo && (
        <div role="status" className="mx-3 my-2 px-4 py-2 rounded-2xl bg-black/85 text-white text-xs flex items-center justify-between">
          {undo.on ? 'Чат в архиве' : 'Чат возвращён'}
          <button type="button" className="font-semibold text-blue-300" onClick={() => archive(undo.id, !undo.on, false)}>Отменить</button>
        </div>
      )}
      {menu && user && (
        <MessageContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={(['pinned', 'archived'] as const).map((key) => {
            const on = prefs[key].includes(menu.id);
            const label = key === 'pinned' ? (on ? 'Открепить' : 'Закрепить') : on ? 'Вернуть из архива' : 'В архив';
            return { id: key, label, onClick: () => void togglePref(user.uid, key, menu.id, !on).catch(console.warn) };
          })}
        />
      )}
      {user && (
        <IconRow
          icon={<Bookmark />}
          color="bg-gradient-to-br from-amber-400 to-rose-500"
          label="Избранное"
          active={!!activeChatId && isSaved(activeChatId)}
          play={savedPlay}
          onClick={() => {
            setSavedPlay((n) => n + 1);
            void openSaved(user.uid).then(onSelectChat).catch(console.warn);
          }}
        />
      )}
      {(archivedCount > 0 || showArchive) && (
        <IconRow
          icon={showArchive ? <ArrowLeft className="w-6 h-6" /> : <ArchiveBox />}
          color="bg-gradient-to-br from-indigo-500 to-sky-500"
          label={showArchive ? 'Все чаты' : 'Архив'}
          note={showArchive ? undefined : archivedCount}
          play={archivePlay}
          onClick={() => {
            setArchivePlay((n) => n + 1);
            setShowArchive(!showArchive);
          }}
        />
      )}
      {chats.length === 0 ? (
        <div className="p-8 text-center text-gray-400 dark:text-gray-600 italic font-light">
          Нет активных чатов. Начните поиск, чтобы написать кому-нибудь.
        </div>
      ) : (
        <div className="flex flex-col">
          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={showArchive ? 'archive' : 'all'}
            initial={{ opacity: 0, x: showArchive ? 60 : -60 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: showArchive ? -60 : 60 }}
            transition={{ duration: 0.18 }}
            className="flex flex-col"
          >
          {shown.map((chat) => {
            const otherUserId = chat.participantIds.find(id => id !== user?.uid);
            const otherUser = otherUserId ? participantsMap[otherUserId] : null;

            return (
              <SwipeRow
                key={chat.id}
                archived={prefs.archived.includes(chat.id)}
                active={activeChatId === chat.id}
                onSwipe={() => user && archive(chat.id, !prefs.archived.includes(chat.id))}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: chat.id }); }}
              >
              {prefs.pinned.includes(chat.id) && <span aria-label="Закреплён" className="absolute right-2 bottom-1 text-[10px] z-10">📌</span>}
              <ChatListItem
                chat={chat}
                otherUser={otherUser}
                isActive={activeChatId === chat.id}
                onClick={() => onSelectChat(chat.id)}
              />
              </SwipeRow>
            );
          })}
          </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
