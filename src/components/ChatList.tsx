import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { chatService } from '../services/chatService';
import { Chat, UserProfile } from '../types';
import { motion } from 'motion/react';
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
  const archivedCount = chats.filter((c) => prefs.archived.includes(c.id)).length;
  const shown = chats
    .filter((c) => prefs.archived.includes(c.id) === (showArchive && archivedCount > 0))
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
      {user && !chats.some((c) => isSaved(c.id)) && (
        <button type="button" onClick={() => void openSaved(user.uid).then(onSelectChat).catch(console.warn)} className="px-5 py-3 text-left text-sm text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5">
          🔖 Избранное
        </button>
      )}
      {chats.length === 0 ? (
        <div className="p-8 text-center text-gray-400 dark:text-gray-600 italic font-light">
          Нет активных чатов. Начните поиск, чтобы написать кому-нибудь.
        </div>
      ) : (
        <div className="flex flex-col">
          {archivedCount > 0 && (
            <button type="button" onClick={() => setShowArchive(!showArchive)} className="px-5 py-3 text-left text-sm text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5">
              {showArchive ? '← Все чаты' : `🗄 Архив (${archivedCount})`}
            </button>
          )}
          {shown.map((chat) => {
            const otherUserId = chat.participantIds.find(id => id !== user?.uid);
            const otherUser = otherUserId ? participantsMap[otherUserId] : null;

            return (
              <SwipeRow
                key={chat.id}
                archived={prefs.archived.includes(chat.id)}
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
        </div>
      )}
    </div>
  );
}
