import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { chatService } from '../services/chatService';
import { isSaved, openSaved } from '../services/features';
import { getUserDisplayName } from '../lib/utils';
import type { Chat, Message, UserProfile } from '../types';

function Target({ chat, uid, onPick }: { chat: Chat; uid: string; onPick: () => void; key?: string }) {
  const [other, setOther] = useState<UserProfile | null>(null);
  const otherId = chat.isGroup || isSaved(chat.id) ? undefined : chat.participantIds.find((id) => id !== uid);
  useEffect(() => (otherId ? chatService.subscribeToUserProfile(otherId, setOther) : undefined), [otherId]);
  const name = chat.isGroup ? chat.groupName || 'Группа' : (other && getUserDisplayName(other)) || '…';
  return (
    <button type="button" onClick={onPick} className="w-full px-5 py-3 text-left text-sm truncate dark:text-white hover:bg-black/5 dark:hover:bg-white/10">
      {name}
    </button>
  );
}

export function ForwardDialog({ uid, onPick, onClose }: { uid: string; onPick: (chatId: string) => void; onClose: () => void }) {
  const [chats, setChats] = useState<Chat[]>([]);
  useEffect(() => chatService.subscribeToChats(uid, setChats), [uid]);
  return (
    <div className="fixed inset-0 z-[250] bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-sm max-h-[70vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1a1a1a] py-2" onClick={(e) => e.stopPropagation()}>
        <h3 className="px-5 py-3 font-medium dark:text-white">Переслать в…</h3>
        <button type="button" onClick={() => void openSaved(uid).then(onPick)} className="w-full px-5 py-3 text-left text-sm dark:text-white hover:bg-black/5 dark:hover:bg-white/10">
          🔖 Избранное
        </button>
        {chats.filter((c) => !isSaved(c.id)).map((c) => (
          <Target key={c.id} chat={c} uid={uid} onPick={() => onPick(c.id)} />
        ))}
      </div>
    </div>
  );
}

// Поиск по загруженным сообщениям; «Искать раньше» подгружает ещё
export function SearchBar({ messages, onJump, onMore, onClose }: {
  messages: Message[];
  onJump: (id: string) => void;
  onMore?: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [step, setStep] = useState(0); // 0 — самое новое совпадение
  const needle = text.trim().toLowerCase();
  const found = needle ? messages.filter((m) => `${m.text || ''} ${m.fileName || ''}`.toLowerCase().includes(needle)).reverse() : [];
  const go = (next: number) => {
    if (!found.length) return;
    const i = (next + found.length) % found.length;
    setStep(i);
    onJump(found[i].id);
  };
  const button = 'p-2 rounded-full text-gray-500 hover:bg-black/5 dark:hover:bg-white/10';
  return (
    <div className="absolute top-3 left-3 right-3 z-30 rounded-[20px] border border-black/5 dark:border-white/10 bg-white/95 dark:bg-[#141414]/95 shadow-md px-2 py-2">
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Закрыть поиск" className={button} onClick={onClose}><X className="w-5 h-5" /></button>
        <input
          autoFocus
          value={text}
          onChange={(e) => { setText(e.target.value); setStep(0); }}
          onKeyDown={(e) => e.key === 'Enter' && go(step)}
          placeholder="Поиск по переписке"
          className="flex-1 min-w-0 bg-transparent outline-none text-sm dark:text-white"
        />
        <span className="text-xs text-gray-400 whitespace-nowrap">{needle ? `${found.length ? step + 1 : 0} из ${found.length}` : ''}</span>
        <button type="button" aria-label="Раньше" className={button} onClick={() => go(step + 1)}><ChevronUp className="w-5 h-5" /></button>
        <button type="button" aria-label="Позже" className={button} onClick={() => go(step - 1)}><ChevronDown className="w-5 h-5" /></button>
      </div>
      {onMore && needle && (
        <button type="button" onClick={onMore} className="w-full py-1 text-xs text-blue-500">Искать в более ранних сообщениях</button>
      )}
    </div>
  );
}
