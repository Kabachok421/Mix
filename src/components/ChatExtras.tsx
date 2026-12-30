import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { chatService } from '../services/chatService';
import { isSaved, openSaved } from '../services/features';
import { getUserDisplayName } from '../lib/utils';
import { FileMessage } from './FileMessage';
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

export function ForwardDialog({ uid, onPick, onClose, title = 'Переслать в…' }: { title?: string; uid: string; onPick: (chatId: string) => void; onClose: () => void }) {
  const [chats, setChats] = useState<Chat[]>([]);
  useEffect(() => chatService.subscribeToChats(uid, setChats), [uid]);
  return (
    <div className="fixed inset-0 z-[250] bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-sm max-h-[70vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#1a1a1a] py-2" onClick={(e) => e.stopPropagation()}>
        <h3 className="px-5 py-3 font-medium dark:text-white">{title}</h3>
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

export function MediaDialog({ messages, chatId, myId, onMore, onClose }: {
  messages: Message[];
  chatId: string;
  myId: string;
  onMore?: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'photo' | 'file' | 'link'>('photo');
  const list = [...messages].reverse();
  const links = list.flatMap((m) => (m.text?.match(/https?:\/\/[^\s<>"]+/g) || []).map((url) => ({ id: m.id + url, url })));
  const items = list.filter((m) => (tab === 'photo' ? m.type === 'image' : m.type === 'file' || m.type === 'voice'));
  return (
    <div className="fixed inset-0 z-[250] bg-black/60 flex items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-md h-[80vh] flex flex-col rounded-3xl bg-white dark:bg-[#161616] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-1 p-3">
          {([['photo', 'Фото'], ['file', 'Файлы'], ['link', 'Ссылки']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`px-3 py-1.5 rounded-full text-sm ${tab === id ? 'bg-blue-500 text-white' : 'text-gray-600 dark:text-gray-300'}`}>
              {label}
            </button>
          ))}
          <button type="button" aria-label="Закрыть" onClick={onClose} className="ml-auto p-2 text-gray-400"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {tab === 'link' ? (
            links.map((l) => (
              <a key={l.id} href={l.url} target="_blank" rel="noreferrer" className="block text-sm text-blue-500 break-all">{l.url}</a>
            ))
          ) : (
            items.map((m) =>
              m.p2p || m.type === 'file' ? (
                <div key={m.id} className="rounded-2xl p-2 bg-black/5 dark:bg-white/10 dark:text-white"><FileMessage message={m} chatId={chatId} isMe={m.senderId === myId} /></div>
              ) : m.type === 'voice' ? (
                <audio key={m.id} controls src={m.url} className="w-full" />
              ) : (
                <img key={m.id} src={m.url} alt="" className="w-full rounded-2xl" />
              )
            )
          )}
          {!(tab === 'link' ? links.length : items.length) && <p className="text-center text-sm text-gray-400 py-8">Здесь пока пусто</p>}
          {onMore && <button type="button" onClick={onMore} className="w-full py-2 text-sm text-blue-500">Загрузить более ранние</button>}
        </div>
      </div>
    </div>
  );
}
