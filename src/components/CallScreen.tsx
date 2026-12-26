import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, Minimize2, MonitorUp, Phone, PhoneOff, SwitchCamera, Video, VideoOff } from 'lucide-react';
import { Avatar } from './Avatar';
import { calls, type CallState } from '../services/callService';
import { cn } from '../lib/utils';

const isPhone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const canShare = !isPhone && !!navigator.mediaDevices?.getDisplayMedia;

export function Media({ stream, ...props }: { stream: MediaStream | null } & React.VideoHTMLAttributes<HTMLVideoElement>) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} autoPlay playsInline {...props} />;
}

export function Button({ label, onClick, className, children }: { label: string; onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={cn('w-14 h-14 rounded-full flex items-center justify-center shrink-0 bg-white/15 text-white active:scale-95 transition', className)}>
      {children}
    </button>
  );
}

export function CallScreen({ call, name, photo }: { call: CallState; name: string; photo?: string }) {
  const [small, setSmall] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (call.phase === 'incoming' || call.phase === 'over') setSmall(false);
  }, [call.phase]);

  const remoteVideo = !!call.remote?.getVideoTracks().some((t) => !t.muted);
  const seconds = call.startedAt ? Math.max(0, Math.floor((now - call.startedAt) / 1000)) : 0;
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const status =
    call.message ||
    { outgoing: 'Вызов…', incoming: call.video ? 'Входящий видеозвонок' : 'Входящий звонок', connecting: 'Соединение…', active: clock, over: '', idle: '' }[call.phase];
  const talking = call.phase === 'active' || call.phase === 'connecting';

  return createPortal(
    <>
      {small && (
        <button type="button" onClick={() => setSmall(false)} className="fixed z-[200] top-[max(0.5rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-emerald-600 text-white text-sm font-medium shadow-lg whitespace-nowrap">
          {name} · {status} · вернуться
        </button>
      )}
      {/* Не убирается при сворачивании: отсюда идёт звук собеседника */}
      <div className={cn('fixed inset-0 z-[200] bg-[#0b0d14] text-white flex flex-col', small && 'invisible pointer-events-none')}>
        <Media stream={call.remote} onLoadedMetadata={() => setNow(Date.now())} className={cn('absolute inset-0 w-full h-full object-contain', !remoteVideo && 'opacity-0')} />
        <div className={cn('relative flex flex-col items-center gap-3 px-6', remoteVideo ? 'pt-6 [text-shadow:0_1px_4px_black]' : 'flex-1 justify-center')}>
          {!remoteVideo && <Avatar src={photo} className="w-32 h-32" />}
          <h2 className="text-2xl font-medium text-center">{name}</h2>
          <p className="text-sm text-white/70 text-center" role="status">{status}</p>
        </div>
        {(call.camera || call.screen) && (
          <Media stream={call.local} muted className={cn('absolute right-4 bottom-32 w-28 sm:w-52 max-h-56 rounded-2xl object-cover border border-white/20', call.camera && '-scale-x-100')} />
        )}
        {call.phase !== 'over' && (
          <div className="relative mt-auto flex flex-wrap items-center justify-center gap-4 px-4 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
            {talking && (
              <>
                <Button label={call.mic ? 'Выключить микрофон' : 'Включить микрофон'} onClick={calls.toggleMic} className={cn(!call.mic && 'bg-white text-black')}>
                  {call.mic ? <Mic /> : <MicOff />}
                </Button>
                <Button label={call.camera ? 'Выключить камеру' : 'Включить камеру'} onClick={() => void calls.toggleCamera()} className={cn(call.camera && 'bg-white text-black')}>
                  {call.camera ? <Video /> : <VideoOff />}
                </Button>
                {call.camera && isPhone && <Button label="Сменить камеру" onClick={() => void calls.flipCamera()}><SwitchCamera /></Button>}
                {canShare && <Button label="Показать экран" onClick={() => void calls.shareScreen()} className={cn(call.screen && 'bg-white text-black')}><MonitorUp /></Button>}
              </>
            )}
            {call.phase !== 'incoming' && <Button label="Свернуть" onClick={() => setSmall(true)}><Minimize2 /></Button>}
            <Button label={call.phase === 'incoming' ? 'Отклонить' : 'Завершить'} onClick={calls.hangUp} className="bg-red-500"><PhoneOff /></Button>
            {call.phase === 'incoming' && <Button label="Ответить" onClick={() => void calls.accept()} className="bg-emerald-500 ml-12"><Phone /></Button>}
          </div>
        )}
      </div>
    </>,
    document.body
  );
}
