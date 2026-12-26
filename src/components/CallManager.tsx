import React, { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { calls } from '../services/callService';
import { chatService } from '../services/chatService';
import { notificationService } from '../services/notificationService';
import { getUserDisplayName } from '../lib/utils';
import type { UserProfile } from '../types';
import { CallScreen } from './CallScreen';
import { GroupCallScreen } from './GroupCallScreen';
import { groupCalls } from '../services/groupCallService';

// Гудки и мелодия вызова без звуковых файлов
function ring(incoming: boolean) {
  const ctx = new AudioContext();
  const beep = () => {
    for (const [i, freq] of (incoming ? [660, 880, 660, 880] : [425]).entries()) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + i * 0.25;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(incoming ? 0.18 : 0.08, at);
      gain.gain.setValueAtTime(0, at + (incoming ? 0.2 : 1));
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 1.1);
    }
    if (incoming) navigator.vibrate?.([400, 200, 400]);
  };
  beep();
  const timer = setInterval(beep, incoming ? 2000 : 4000);
  return () => {
    clearInterval(timer);
    navigator.vibrate?.(0);
    void ctx.close();
  };
}

export function CallManager() {
  const { user } = useAuth();
  const [call, setCall] = useState(calls.get);
  const [peer, setPeer] = useState<UserProfile | null>(null);

  useEffect(() => calls.subscribe(setCall), []);
  const [group, setGroup] = useState(groupCalls.get);
  useEffect(() => groupCalls.subscribe(setGroup), []);
  useEffect(() => (user?.uid ? groupCalls.listen(user.uid) : undefined), [user?.uid]);
  useEffect(() => (user?.uid ? calls.listen(user.uid) : undefined), [user?.uid]);
  useEffect(() => {
    setPeer(null);
    if (call.peerId) return chatService.subscribeToUserProfile(call.peerId, setPeer);
  }, [call.peerId]);

  const incoming = call.phase === 'incoming' || group.phase === 'incoming';
  const ringing = incoming || call.phase === 'outgoing';
  useEffect(() => (ringing ? ring(incoming) : undefined), [ringing, incoming]);
  useEffect(() => {
    if (group.phase === 'incoming') notificationService.notifyIncomingCall(group.chatId, 'Групповой звонок');
  }, [group.phase, group.chatId]);

  const name = (peer && getUserDisplayName(peer)) || 'Собеседник';
  useEffect(() => {
    if (call.phase !== 'incoming' || !user) return;
    notificationService.notifyIncomingCall([user.uid, call.peerId].sort().join('_'), name);
  }, [call.phase, call.peerId, name]);

  const busy = group.phase === 'joined' || call.phase === 'connecting' || call.phase === 'active' || call.phase === 'outgoing';
  useEffect(() => {
    if (!busy) return;
    notificationService.setCallActive(true);
    return () => notificationService.setCallActive(false);
  }, [busy]);

  if (!user) return null;
  if (group.phase !== 'idle') return <GroupCallScreen call={group} myId={user.uid} />;
  if (call.phase !== 'idle') return <CallScreen call={call} name={name} photo={peer?.photoURL} />;
  return group.message ? <div role="status" className="fixed z-[200] top-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/85 text-white text-sm">{group.message}</div> : null;
}
