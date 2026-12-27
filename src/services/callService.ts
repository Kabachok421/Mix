// Звонки один на один по WebRTC. Звук и видео идут напрямую между устройствами, через Firestore
// передаются только «приглашение» и «ответ» (кандидаты ICE сразу внутри них, чтобы не тратить записи).
//   calls/{id}: callerId, calleeId, participantIds, video, status, offer, answer, createdAt, updatedAt

import { addDoc, collection, doc, onSnapshot, query, runTransaction, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { sendPush } from './pushService';
import { getIceServers } from '../lib/iceServers';

export type EndReason = 'ended' | 'rejected' | 'busy' | 'missed' | 'failed';
export interface CallState {
  phase: 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'over';
  peerId: string;
  video: boolean; // с каким видом звонили
  mic: boolean;
  camera: boolean;
  screen: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
  startedAt: number;
  message: string;
}

const IDLE: CallState = { phase: 'idle', peerId: '', video: false, mic: true, camera: false, screen: false, local: null, remote: null, startedAt: 0, message: '' };
const RING_MS = 45_000;
const TEXT: Record<EndReason, string> = {
  ended: 'Звонок завершён', rejected: 'Звонок отклонён', busy: 'Собеседник занят',
  missed: 'Нет ответа', failed: 'Не удалось соединиться',
};

let state = IDLE;
const listeners = new Set<(s: CallState) => void>();
const set = (patch: Partial<CallState>) => {
  state = { ...state, ...patch };
  listeners.forEach((cb) => cb(state));
};

let myId = '';
let inGroupCall = () => false;
export const setGroupBusy = (check: () => boolean) => (inGroupCall = check);
let callId = '';
let offer: RTCSessionDescriptionInit | null = null;
let pc: RTCPeerConnection | null = null;
let audioSender: RTCRtpSender | null = null;
let videoSender: RTCRtpSender | null = null;
let facing: 'user' | 'environment' = 'user';
let stopWatch: (() => void) | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
let lostTimer: ReturnType<typeof setTimeout> | undefined;
let session = 0; // растёт при каждом завершении: отменяет незаконченные шаги старого звонка

const callRef = (id: string) => doc(db, 'calls', id);
const mark = (id: string, status: EndReason) =>
  updateDoc(callRef(id), { status, updatedAt: serverTimestamp() }).catch((e) => console.warn('call status:', e));

export const camera = (side: typeof facing = facing) => ({ facingMode: side, width: { ideal: 1280 }, height: { ideal: 720 } });

export async function getMedia(video: boolean): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Этот браузер не даёт доступ к микрофону. Откройте Mix по https.');
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio, video: video ? camera() : false });
  } catch (e) {
    // Нет камеры или она занята: звоним хотя бы голосом
    if (video) return navigator.mediaDevices.getUserMedia({ audio });
    throw new Error('Нет доступа к микрофону. Разрешите его в настройках устройства.');
  }
}

export function gathered(peer: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    if (peer.iceGatheringState === 'complete') return resolve();
    const done = () => resolve();
    setTimeout(done, 2500);
    peer.addEventListener('icegatheringstatechange', () => peer.iceGatheringState === 'complete' && done());
  });
}

function createPeer() {
  const peer = new RTCPeerConnection({ iceServers: getIceServers() });
  const remote = new MediaStream();
  peer.ontrack = (e) => {
    remote.addTrack(e.track);
    set({ remote: new MediaStream(remote.getTracks()) });
  };
  peer.onconnectionstatechange = () => {
    if (pc !== peer) return;
    clearTimeout(lostTimer);
    if (peer.connectionState === 'connected') {
      timers.forEach(clearTimeout);
      set({ phase: 'active', startedAt: state.startedAt || Date.now(), message: '' });
    } else if (peer.connectionState === 'failed') {
      finish('failed', true);
    } else if (peer.connectionState === 'disconnected') {
      set({ message: 'Связь прерывается…' });
      lostTimer = setTimeout(() => finish('failed', true), 15_000);
    }
  };
  return peer;
}

function release() {
  session++;
  timers.forEach(clearTimeout);
  timers = [];
  clearTimeout(lostTimer);
  stopWatch?.();
  stopWatch = null;
  pc?.close();
  pc = null;
  state.local?.getTracks().forEach((t) => t.stop());
  callId = '';
  offer = null;
  facing = 'user';
}

// Завершить у себя; tell — сообщить об этом собеседнику
function finish(reason: EndReason, tell: boolean, message = TEXT[reason]) {
  if (state.phase === 'idle' || state.phase === 'over') return;
  if (tell && callId) void mark(callId, reason);
  release();
  set({ phase: 'over', local: null, remote: null, message });
  timers.push(setTimeout(() => set(IDLE), 2000));
}

function watchCall(id: string) {
  stopWatch = onSnapshot(callRef(id), async (snap) => {
    const d = snap.data();
    if (!d || id !== callId) return;
    if (['ended', 'rejected', 'busy', 'missed', 'failed'].includes(d.status)) return finish(d.status, false);
    // Ответили на другом вашем устройстве
    if (d.status === 'accepted' && state.phase === 'incoming') return finish('ended', false, 'Ответили на другом устройстве');
    if (d.answer && d.callerId === myId && pc && pc.signalingState === 'have-local-offer') {
      set({ phase: 'connecting' });
      await pc.setRemoteDescription(d.answer).catch(() => finish('failed', true));
    }
  }, () => finish('failed', false));
}

export const calls = {
  get: () => state,
  subscribe(cb: (s: CallState) => void) {
    listeners.add(cb);
    cb(state);
    return () => void listeners.delete(cb);
  },

  // Входящие. Вызывается после входа в аккаунт
  listen(uid: string) {
    myId = uid;
    const q = query(collection(db, 'calls'), where('participantIds', 'array-contains', uid), where('status', '==', 'ringing'));
    const stop = onSnapshot(q, (snap) => {
      if (snap.metadata.fromCache) return;
      for (const d of snap.docs) {
        const data = d.data();
        const age = Date.now() - (data.createdAt?.toMillis?.() ?? Date.now());
        if (data.callerId === uid || d.id === callId || age > RING_MS * 2 || !data.offer) continue;
        if (inGroupCall() || (state.phase !== 'idle' && state.phase !== 'over')) {
          void mark(d.id, 'busy');
          continue;
        }
        release();
        callId = d.id;
        offer = data.offer;
        set({ ...IDLE, phase: 'incoming', peerId: data.callerId, video: !!data.video });
        watchCall(d.id);
        timers.push(setTimeout(() => finish('missed', false), RING_MS));
      }
    }, (e) => console.warn('incoming calls:', e));
    return () => {
      stop();
      calls.hangUp();
    };
  },

  async start(peerId: string, video: boolean) {
    if (inGroupCall() || (state.phase !== 'idle' && state.phase !== 'over')) return;
    release();
    const mine = session;
    set({ ...IDLE, phase: 'outgoing', peerId, video, camera: video });
    try {
      const local = await getMedia(video);
      if (mine !== session) return local.getTracks().forEach((t) => t.stop());
      set({ local, camera: local.getVideoTracks().length > 0 });
      const peer = (pc = createPeer());
      // Оба канала есть сразу: камеру можно включить посреди звонка без повторного согласования
      audioSender = peer.addTransceiver(local.getAudioTracks()[0], { direction: 'sendrecv' }).sender;
      videoSender = peer.addTransceiver(local.getVideoTracks()[0] ?? 'video', { direction: 'sendrecv' }).sender;
      await peer.setLocalDescription(await peer.createOffer());
      await gathered(peer);
      if (mine !== session) return;
      const ref = await addDoc(collection(db, 'calls'), {
        callerId: myId,
        calleeId: peerId,
        participantIds: [myId, peerId],
        video,
        status: 'ringing',
        offer: { type: 'offer', sdp: peer.localDescription!.sdp },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (mine !== session) return void mark(ref.id, 'ended'); // сбросили, пока звонок создавался
      callId = ref.id;
      void sendPush({ callId: ref.id });
      watchCall(ref.id);
      timers.push(setTimeout(() => finish('missed', true), RING_MS));
    } catch (e: any) {
      if (mine === session) finish('failed', true, e?.message);
    }
  },

  async accept() {
    if (state.phase !== 'incoming' || !offer) return;
    const mine = session;
    const id = callId;
    set({ phase: 'connecting' });
    try {
      const local = await getMedia(state.video);
      if (mine !== session) return local.getTracks().forEach((t) => t.stop());
      set({ local, camera: local.getVideoTracks().length > 0 });
      const peer = (pc = createPeer());
      await peer.setRemoteDescription(offer);
      for (const t of peer.getTransceivers()) {
        const kind = t.receiver.track.kind;
        t.direction = 'sendrecv';
        await t.sender.replaceTrack(local.getTracks().find((track) => track.kind === kind) ?? null);
        if (kind === 'audio') audioSender = t.sender;
        else videoSender = t.sender;
      }
      await peer.setLocalDescription(await peer.createAnswer());
      await gathered(peer);
      if (mine !== session) return;
      // Транзакция: ответить может только одно из ваших устройств
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(callRef(id));
        if (snap.data()?.status !== 'ringing') throw new Error('Звонок уже завершён');
        tx.update(callRef(id), { status: 'accepted', answer: { type: 'answer', sdp: peer.localDescription!.sdp }, updatedAt: serverTimestamp() });
      });
      timers.forEach(clearTimeout);
      timers = [setTimeout(() => finish('failed', true), 30_000)];
      if (peer.connectionState === 'connected') timers.forEach(clearTimeout);
    } catch (e: any) {
      if (mine === session) finish('failed', true, e?.message);
    }
  },

  hangUp() {
    finish(state.phase === 'incoming' ? 'rejected' : 'ended', true);
  },

  toggleMic() {
    const mic = !state.mic;
    state.local?.getAudioTracks().forEach((t) => (t.enabled = mic));
    set({ mic });
  },

  async toggleCamera() {
    if (!state.local || !videoSender) return;
    const old = state.local.getVideoTracks();
    if (state.camera || state.screen) {
      await videoSender.replaceTrack(null);
      old.forEach((t) => t.stop());
      return set({ camera: false, screen: false, local: new MediaStream(state.local.getAudioTracks()) });
    }
    await calls.useVideo(() => navigator.mediaDevices.getUserMedia({ video: camera() }), false);
  },

  async flipCamera() {
    if (!state.camera) return;
    facing = facing === 'user' ? 'environment' : 'user';
    state.local?.getVideoTracks().forEach((t) => t.stop()); // телефон не откроет вторую камеру, пока занята первая
    await calls.useVideo(() => navigator.mediaDevices.getUserMedia({ video: camera() }), false);
  },

  async shareScreen() {
    if (state.screen) return calls.toggleCamera();
    await calls.useVideo(() => navigator.mediaDevices.getDisplayMedia({ video: true }), true);
  },

  async useVideo(open: () => Promise<MediaStream>, screen: boolean) {
    const mine = session;
    try {
      const track = (await open()).getVideoTracks()[0];
      if (mine !== session || !videoSender || !state.local) return track.stop();
      await videoSender.replaceTrack(track);
      state.local.getVideoTracks().forEach((t) => t.stop());
      if (screen) track.onended = () => state.screen && void calls.toggleCamera();
      set({ camera: !screen, screen, local: new MediaStream([...state.local.getAudioTracks(), track]) });
    } catch (e) {
      console.warn('video:', e);
      set({ camera: false, screen: false, message: screen ? 'Не удалось показать экран' : 'Нет доступа к камере' });
    }
  },
};
