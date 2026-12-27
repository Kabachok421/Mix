// Групповые звонки «каждый с каждым», без своего сервера.
//   chats/{чат}/callMembers/{uid}       — кто сейчас в звонке: session, seenAt, video
//   chats/{чат}/callSignals/{от}_{кому} — приглашение или ответ для одной пары участников
//   calls/{id} с group: true            — только чтобы у остальных зазвонило

import { addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { sendPush } from './pushService';
import { getIceServers } from '../lib/iceServers';
import { calls, camera, gathered, getMedia, setGroupBusy } from './callService';

export const MAX_MEMBERS = 8;
const BEAT_MS = 30_000;
const STALE_MS = 100_000;
const RING_MS = 45_000;

export interface Member {
  uid: string;
  stream: MediaStream | null;
  state: 'connecting' | 'connected' | 'failed';
}
export interface GroupState {
  chatId: string;
  phase: 'idle' | 'incoming' | 'joined';
  from: string; // кто звонит
  video: boolean;
  members: Member[];
  local: MediaStream | null;
  mic: boolean;
  camera: boolean;
  screen: boolean;
  message: string;
}
const IDLE: GroupState = { chatId: '', phase: 'idle', from: '', video: false, members: [], local: null, mic: true, camera: false, screen: false, message: '' };

interface Peer {
  session: string;
  pc: RTCPeerConnection;
  stream: MediaStream | null;
  state: Member['state'];
  audio?: RTCRtpSender;
  video?: RTCRtpSender;
}

let state = IDLE;
const listeners = new Set<(s: GroupState) => void>();
const set = (patch: Partial<GroupState>) => {
  state = { ...state, ...patch };
  listeners.forEach((cb) => cb(state));
};

let myId = '';
setGroupBusy(() => state.phase === 'joined');
let session = '';
let ringId = ''; // документ calls, который начали мы или который сейчас звонит у нас
let facing: 'user' | 'environment' = 'user';
let cleanup: (() => void)[] = [];
const peers = new Map<string, Peer>();
const seen = new Map<string, { session: string; stamp: number; at: number }>();

const memberRef = (chatId: string, uid: string) => doc(db, 'chats', chatId, 'callMembers', uid);
const signalRef = (chatId: string, from: string, to: string) => doc(db, 'chats', chatId, 'callSignals', `${from}_${to}`);
const quiet = (p: Promise<unknown>) => void p.catch((e) => console.warn('group call:', e));
const stopRinging = (id: string) => quiet(updateDoc(doc(db, 'calls', id), { status: 'ended', updatedAt: serverTimestamp() }));

const publish = () =>
  set({ members: [...peers].map(([uid, p]) => ({ uid, stream: p.stream, state: p.state })) });

function drop(uid: string) {
  peers.get(uid)?.pc.close();
  peers.delete(uid);
}

function newPeer(uid: string, theirSession: string): Peer {
  drop(uid);
  const pc = new RTCPeerConnection({ iceServers: getIceServers() });
  const peer: Peer = { session: theirSession, pc, stream: null, state: 'connecting' };
  const tracks: MediaStreamTrack[] = [];
  pc.ontrack = (e) => {
    tracks.push(e.track);
    peer.stream = new MediaStream(tracks);
    publish();
  };
  pc.onconnectionstatechange = () => {
    if (peers.get(uid) !== peer) return;
    if (pc.connectionState === 'connected') peer.state = 'connected';
    if (pc.connectionState === 'failed') peer.state = 'failed';
    publish();
  };
  peers.set(uid, peer);
  publish();
  return peer;
}

const myTrack = (kind: string) => state.local?.getTracks().find((t) => t.kind === kind) ?? null;

async function signal(chatId: string, to: string, peer: Peer, type: 'offer' | 'answer') {
  await gathered(peer.pc);
  if (peers.get(to) !== peer) return;
  await setDoc(signalRef(chatId, myId, to), {
    from: myId, to, type, sdp: peer.pc.localDescription!.sdp,
    fromSession: session, toSession: peer.session, updatedAt: serverTimestamp(),
  });
}

async function offerTo(chatId: string, uid: string, theirSession: string) {
  const peer = newPeer(uid, theirSession);
  peer.audio = peer.pc.addTransceiver(myTrack('audio') ?? 'audio', { direction: 'sendrecv' }).sender;
  peer.video = peer.pc.addTransceiver(myTrack('video') ?? 'video', { direction: 'sendrecv' }).sender;
  await peer.pc.setLocalDescription(await peer.pc.createOffer());
  await signal(chatId, uid, peer, 'offer');
}

async function answerTo(chatId: string, uid: string, theirSession: string, sdp: string) {
  const peer = newPeer(uid, theirSession);
  await peer.pc.setRemoteDescription({ type: 'offer', sdp });
  for (const t of peer.pc.getTransceivers()) {
    const kind = t.receiver.track.kind;
    t.direction = 'sendrecv';
    await t.sender.replaceTrack(myTrack(kind));
    if (kind === 'audio') peer.audio = t.sender;
    else peer.video = t.sender;
  }
  await peer.pc.setLocalDescription(await peer.pc.createAnswer());
  await signal(chatId, uid, peer, 'answer');
}

function connect(chatId: string) {
  const mine = session;
  const members = new Map<string, string>(); // uid → session
  let signals: any[] = [];

  // Из двух участников приглашение шлёт тот, чей uid меньше; второй отвечает
  const sync = () => {
    if (session !== mine) return;
    for (const uid of [...peers.keys()]) if (members.get(uid) !== peers.get(uid)!.session) drop(uid);
    for (const [uid, theirs] of members) {
      const peer = peers.get(uid);
      const got = signals.find((s) => s.from === uid && s.fromSession === theirs && s.toSession === mine);
      if (myId < uid) {
        if (!peer) quiet(offerTo(chatId, uid, theirs));
        else if (got?.type === 'answer' && peer.pc.signalingState === 'have-local-offer') {
          quiet(peer.pc.setRemoteDescription({ type: 'answer', sdp: got.sdp }));
        }
      } else if (!peer && got?.type === 'offer') {
        quiet(answerTo(chatId, uid, theirs, got.sdp));
      }
    }
    publish();
  };

  const scan = (docs: { uid: string; session: string; stamp: number }[]) => {
    members.clear();
    for (const d of docs) {
      if (d.uid === myId) continue;
      const old = seen.get(d.uid);
      // Свежесть считаем по своим часам; совсем старые записи (после сбоя) отбрасываем сразу
      const at = old && old.session === d.session && old.stamp === d.stamp ? old.at : !old && Date.now() - d.stamp > 5 * 60_000 ? 0 : Date.now();
      seen.set(d.uid, { session: d.session, stamp: d.stamp, at });
      if (Date.now() - at < STALE_MS) members.set(d.uid, d.session);
    }
    sync();
  };

  let last: { uid: string; session: string; stamp: number }[] = [];
  const stopMembers = onSnapshot(
    collection(db, 'chats', chatId, 'callMembers'),
    (snap) => {
      if (snap.metadata.fromCache) return;
      last = snap.docs.map((d) => ({ uid: d.id, session: d.data().session, stamp: d.data().seenAt?.toMillis?.() ?? Date.now() }));
      scan(last);
    },
    (e) => {
      console.warn('group call:', e);
      groupCalls.leave('Нет доступа к звонку. Опубликуйте новые правила Firestore.');
    }
  );
  const stopSignals = onSnapshot(
    query(collection(db, 'chats', chatId, 'callSignals'), where('to', '==', myId)),
    (snap) => {
      signals = snap.docs.map((d) => d.data());
      sync();
    },
    (e) => console.warn('group signals:', e)
  );

  const beat = () =>
    quiet(setDoc(memberRef(chatId, myId), { session: mine, video: state.camera, seenAt: serverTimestamp() }));
  beat();
  const timer = setInterval(() => {
    beat();
    scan(last);
  }, BEAT_MS);
  window.addEventListener('pagehide', leaveNow);
  cleanup = [stopMembers, stopSignals, () => clearInterval(timer), () => window.removeEventListener('pagehide', leaveNow)];
}

const leaveNow = () => groupCalls.leave();

export const groupCalls = {
  get: () => state,
  subscribe(cb: (s: GroupState) => void) {
    listeners.add(cb);
    cb(state);
    return () => void listeners.delete(cb);
  },

  // Входящие групповые. Вызывается после входа в аккаунт
  listen(uid: string) {
    myId = uid;
    const q = query(collection(db, 'calls'), where('participantIds', 'array-contains', uid), where('status', '==', 'ringing'));
    const skipped = new Set<string>();
    const stop = onSnapshot(q, (snap) => {
      if (snap.metadata.fromCache) return;
      const ringing = snap.docs.filter((d) => {
        const data = d.data();
        return data.group && data.callerId !== uid && Date.now() - (data.createdAt?.toMillis?.() ?? Date.now()) < RING_MS * 2;
      });
      if (state.phase === 'incoming' && !ringing.some((d) => d.id === ringId)) set(IDLE);
      for (const d of ringing) {
        if (skipped.has(d.id) || state.phase !== 'idle' || !['idle', 'over'].includes(calls.get().phase)) continue;
        skipped.add(d.id);
        const data = d.data();
        ringId = d.id;
        set({ ...IDLE, phase: 'incoming', chatId: data.chatId, from: data.callerId, video: !!data.video });
        setTimeout(() => state.phase === 'incoming' && ringId === d.id && set(IDLE), RING_MS);
      }
    }, (e) => console.warn('incoming group calls:', e));
    return () => {
      stop();
      groupCalls.leave();
    };
  },

  // Идёт ли звонок в группе (для кнопки «Присоединиться»)
  watchRoom(chatId: string, cb: (count: number) => void) {
    let stamps: number[] = [];
    const count = () => cb(stamps.filter((t) => Date.now() - t < STALE_MS).length);
    const stop = onSnapshot(
      collection(db, 'chats', chatId, 'callMembers'),
      (snap) => {
        stamps = snap.docs.map((d) => d.data().seenAt?.toMillis?.() ?? Date.now());
        count();
      },
      (e) => console.warn('group room:', e)
    );
    const timer = setInterval(count, BEAT_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  },

  // ring = имя участников группы: начать новый звонок и позвонить им; без него — просто присоединиться
  async join(chatId: string, video: boolean, ring?: string[], inRoom = 0) {
    if (state.phase === 'joined' || !['idle', 'over'].includes(calls.get().phase)) return;
    if (inRoom >= MAX_MEMBERS) return set({ ...IDLE, message: `В звонке уже ${MAX_MEMBERS} человек` });
    const mine = (session = crypto.randomUUID());
    seen.clear();
    facing = 'user';
    set({ ...IDLE, phase: 'joined', chatId, video });
    try {
      const local = await getMedia(video);
      if (session !== mine) return local.getTracks().forEach((t) => t.stop());
      set({ local, camera: local.getVideoTracks().length > 0 });
      connect(chatId);
      if (ring) {
        const ref = await addDoc(collection(db, 'calls'), {
          group: true, chatId, video, callerId: myId, participantIds: ring,
          status: 'ringing', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        if (session !== mine) return stopRinging(ref.id);
        ringId = ref.id;
        void sendPush({ callId: ref.id });
        setTimeout(() => stopRinging(ref.id), RING_MS);
      }
    } catch (e: any) {
      if (session === mine) groupCalls.leave(e?.message || 'Не удалось начать звонок');
    }
  },

  leave(message = '') {
    if (state.phase === 'idle') return;
    if (state.phase === 'incoming') return set(IDLE); // отклонить: только у себя, остальные говорят дальше
    const { chatId } = state;
    session = '';
    cleanup.forEach((f) => f());
    cleanup = [];
    quiet(deleteDoc(memberRef(chatId, myId)));
    for (const uid of peers.keys()) {
      quiet(deleteDoc(signalRef(chatId, myId, uid)));
      drop(uid);
    }
    if (ringId) stopRinging(ringId);
    ringId = '';
    state.local?.getTracks().forEach((t) => t.stop());
    set({ ...IDLE, message });
    if (message) setTimeout(() => state.phase === 'idle' && set(IDLE), 4000);
  },

  toggleMic() {
    const mic = !state.mic;
    state.local?.getAudioTracks().forEach((t) => (t.enabled = mic));
    set({ mic });
  },

  async setVideo(open: (() => Promise<MediaStream>) | null, screen = false) {
    const mine = session;
    if (!state.local) return;
    try {
      state.local.getVideoTracks().forEach((t) => t.stop()); // телефон не откроет вторую камеру, пока занята первая
      const track = open ? (await open()).getVideoTracks()[0] : null;
      if (session !== mine || !state.local) return track?.stop();
      await Promise.all([...peers.values()].map((p) => p.video?.replaceTrack(track)));
      if (track && screen) track.onended = () => state.screen && void groupCalls.setVideo(null);
      set({ camera: !!track && !screen, screen, message: '', local: new MediaStream([...state.local.getAudioTracks(), ...(track ? [track] : [])]) });
    } catch (e) {
      console.warn('video:', e);
      await Promise.all([...peers.values()].map((p) => p.video?.replaceTrack(null)));
      set({ camera: false, screen: false, message: screen ? 'Не удалось показать экран' : 'Нет доступа к камере' });
    }
  },
  toggleCamera: () => groupCalls.setVideo(state.camera || state.screen ? null : () => navigator.mediaDevices.getUserMedia({ video: camera(facing) })),
  flipCamera() {
    facing = facing === 'user' ? 'environment' : 'user';
    return groupCalls.setVideo(() => navigator.mediaDevices.getUserMedia({ video: camera(facing) }));
  },
  shareScreen: () => groupCalls.setVideo(state.screen ? null : () => navigator.mediaDevices.getDisplayMedia({ video: true }), !state.screen),
};
