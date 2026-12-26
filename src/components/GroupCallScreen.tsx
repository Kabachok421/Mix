import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, Minimize2, MonitorUp, Phone, PhoneOff, SwitchCamera, Video, VideoOff } from 'lucide-react';
import { Avatar } from './Avatar';
import { Button, Media } from './CallScreen';
import { groupCalls, type GroupState } from '../services/groupCallService';
import { chatService } from '../services/chatService';
import { getUserDisplayName, cn } from '../lib/utils';
import type { UserProfile } from '../types';

const isPhone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const canShare = !isPhone && !!navigator.mediaDevices?.getDisplayMedia;

function Tile({ uid, me, stream, note }: { uid: string; me?: boolean; stream: MediaStream | null; note?: string; key?: string }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => chatService.subscribeToUserProfile(uid, setProfile), [uid]);
  // Дорожка собеседника «оживает» без события React
  useEffect(() => {
    const t = setInterval(() => redraw((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const video = !!stream?.getVideoTracks().some((t) => !t.muted && t.readyState === 'live');
  return (
    <div className="relative min-h-0 min-w-0 rounded-2xl overflow-hidden bg-white/5 flex items-center justify-center">
      <Media stream={stream} muted={me} className={cn('absolute inset-0 w-full h-full object-cover', !video && 'opacity-0')} />
      {!video && <Avatar src={profile?.photoURL} className="w-20 h-20" />}
      <span className="absolute left-2 bottom-2 px-2 py-0.5 rounded-full bg-black/60 text-xs max-w-[90%] truncate">
        {me ? 'Вы' : (profile && getUserDisplayName(profile)) || 'Участник'}
        {note ? ` · ${note}` : ''}
      </span>
    </div>
  );
}

export function GroupCallScreen({ call, myId }: { call: GroupState; myId: string }) {
  const [small, setSmall] = useState(false);
  const [title, setTitle] = useState('Групповой звонок');
  useEffect(() => {
    setSmall(false);
    if (call.chatId) return chatService.subscribeToChat(call.chatId, (c) => c?.groupName && setTitle(c.groupName));
  }, [call.chatId]);

  const count = call.members.length + 1;
  const incoming = call.phase === 'incoming';
  return createPortal(
    <>
      {small && (
        <button type="button" onClick={() => setSmall(false)} className="fixed z-[200] top-[max(0.5rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-emerald-600 text-white text-sm font-medium shadow-lg whitespace-nowrap">
          {title} · в звонке {count} · вернуться
        </button>
      )}
      <div className={cn('fixed inset-0 z-[200] bg-[#0b0d14] text-white flex flex-col', small && 'invisible pointer-events-none')}>
        <div className="px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2 text-center">
          <h2 className="text-lg font-medium truncate">{title}</h2>
          <p className="text-xs text-white/70" role="status">
            {call.message || (incoming ? 'Входящий групповой звонок' : count === 1 ? 'Ждём участников…' : `В звонке: ${count}`)}
          </p>
        </div>
        {incoming ? (
          <div className="flex-1" />
        ) : (
          <div className={cn('flex-1 min-h-0 grid gap-2 p-2 auto-rows-fr', count > 4 ? 'grid-cols-2 sm:grid-cols-3' : count > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
            <Tile uid={myId} me stream={call.local} />
            {call.members.map((m) => (
              <Tile key={m.uid} uid={m.uid} stream={m.stream} note={m.state === 'failed' ? 'нет связи' : m.state === 'connecting' ? 'соединение…' : ''} />
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-4 px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {incoming ? (
            <>
              <Button label="Отклонить" onClick={() => groupCalls.leave()} className="bg-red-500"><PhoneOff /></Button>
              <Button label="Присоединиться" onClick={() => void groupCalls.join(call.chatId, call.video)} className="bg-emerald-500 ml-12"><Phone /></Button>
            </>
          ) : (
            <>
              <Button label={call.mic ? 'Выключить микрофон' : 'Включить микрофон'} onClick={groupCalls.toggleMic} className={cn(!call.mic && 'bg-white text-black')}>
                {call.mic ? <Mic /> : <MicOff />}
              </Button>
              <Button label={call.camera ? 'Выключить камеру' : 'Включить камеру'} onClick={() => void groupCalls.toggleCamera()} className={cn(call.camera && 'bg-white text-black')}>
                {call.camera ? <Video /> : <VideoOff />}
              </Button>
              {call.camera && isPhone && <Button label="Сменить камеру" onClick={() => void groupCalls.flipCamera()}><SwitchCamera /></Button>}
              {canShare && <Button label="Показать экран" onClick={() => void groupCalls.shareScreen()} className={cn(call.screen && 'bg-white text-black')}><MonitorUp /></Button>}
              <Button label="Свернуть" onClick={() => setSmall(true)}><Minimize2 /></Button>
              <Button label="Выйти из звонка" onClick={() => groupCalls.leave()} className="bg-red-500"><PhoneOff /></Button>
            </>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
