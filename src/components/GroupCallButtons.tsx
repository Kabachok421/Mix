import React, { useEffect, useState } from 'react';
import { Phone, Video } from 'lucide-react';
import { groupCalls } from '../services/groupCallService';

// Кнопки в шапке группы: начать звонок или присоединиться к идущему
export function GroupCallButtons({ chatId, members }: { chatId: string; members: string[] }) {
  const [inRoom, setInRoom] = useState(0);
  useEffect(() => groupCalls.watchRoom(chatId, setInRoom), [chatId]);
  const button = 'p-2 mr-1 rounded-full transition-colors text-gray-400 hover:text-green-500 hover:bg-gray-100 dark:hover:bg-[#222]';
  if (inRoom > 0) {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); void groupCalls.join(chatId, false, undefined, inRoom); }} className="mr-1 px-3 py-1.5 rounded-full bg-emerald-500 text-white text-xs font-medium whitespace-nowrap">
        Войти · {inRoom}
      </button>
    );
  }
  return (
    <>
      {[false, true].map((video) => (
        <button
          key={String(video)}
          type="button"
          title={video ? 'Групповой видеозвонок' : 'Групповой звонок'}
          aria-label={video ? 'Групповой видеозвонок' : 'Групповой звонок'}
          onClick={(e) => { e.stopPropagation(); void groupCalls.join(chatId, video, members); }}
          className={button}
        >
          {video ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
        </button>
      ))}
    </>
  );
}
