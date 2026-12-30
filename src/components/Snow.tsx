// Новогодний снег: падает поверх приложения, оседает на поле ввода (элемент с data-snow-ledge),
// из него лепятся снежки (взять, катать, кинуть), из двух — снеговик. Сильный бросок вверх летит собеседнику.

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isSnowSeason, useSnowEnabled } from '../lib/snowSetting';
import { watchSnow, writeSnow } from '../services/snow';

interface Props {
  chatId?: string;
  myId?: string;
  peerId?: string | null; // только личный чат
  paused?: boolean; // открыто окно приложения
}

const STEP = 4; // ширина столбика сугроба, px
const MAX_DEPTH = 14; // столько нападает само
const INSET = 24; // поле скруглено, по краям снег не держится
const MOUND_DEPTH = 40; // а такой высоты бывает рассыпавшийся снеговик
const READY = 14; // радиус, с которого снежок можно кинуть собеседнику
const MAX_R = 28;
const GRAVITY = 1500;

// Координаты отсчитываются от левого верхнего угла поля ввода
interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  angle: number;
  lumps: number[]; // неровности контура
  base?: Ball; // голова снеговика стоит на нижнем шаре
}

const makeBall = (x: number, y: number, r: number): Ball => ({
  x, y, r, vx: 0, vy: 0, angle: 0,
  lumps: Array.from({ length: 14 }, () => 0.94 + Math.random() * 0.11),
});
const ALIVE_MS = 3 * 60 * 1000;
const BEAT_MS = 90 * 1000;

// Сугроб и снежки переживают переключение чатов
let heap: number[] = [];
let balls: Ball[] = [];

// Сколько может нападать в столбик: волнистый край, к концам шапка сходит на нет
const seed = Math.random() * 100;
const limit = (i: number) =>
  MAX_DEPTH *
  (0.62 + 0.26 * Math.sin(i * 0.09 + seed) + 0.12 * Math.sin(i * 0.37 + seed * 3)) *
  Math.min(1, 0.2 + Math.min(i, heap.length - 1 - i) / 10);

export function Snow(props: Props) {
  const [enabled] = useSnowEnabled();
  if (!enabled || !isSnowSeason()) return null;
  return <SnowScene {...props} />;
}

function SnowScene({ chatId, myId, peerId, paused }: Props) {
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const catchRef = useRef<HTMLButtonElement>(null);
  const [hint, setHint] = useState('');
  const [toast, setToast] = useState('');
  const [peerHere, setPeerHere] = useState(false);
  const canThrow = !!(chatId && myId && peerId);

  // Всё, что меняется каждый кадр, живёт здесь, а не в состоянии React
  const world = useRef({
    held: null as null | { ball: Ball; pointer: number; trail: { x: number; y: number; t: number }[] },
    crumbs: [] as { x: number; y: number; vx: number; vy: number; r: number; life: number }[],
    flying: null as null | { x: number; y: number; vx: number; vy: number; r: number },
    incoming: null as null | { id: string; size: number; t0: number; tx: number; ty: number; x: number; y: number; r: number },
    splat: null as null | { t0: number; dots: { x: number; y: number; r: number }[] },
    peerHere: false,
    hint: '',
  }).current;

  const say = useRef<(text: string) => void>(() => {});
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  say.current = (text) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(''), 2500);
  };

  // --- Связь с собеседником ---
  useEffect(() => {
    if (!canThrow) return;
    let lastThrow: string | undefined;
    let lastReply: string | undefined;
    let first = true;
    let peer = { here: false, seenAt: 0 };
    const refresh = () => {
      world.peerHere = peer.here && Date.now() - peer.seenAt < ALIVE_MS;
      setPeerHere(world.peerHere);
    };
    const presence = () => void writeSnow(chatId!, myId!, { here: !document.hidden });
    presence();
    const beat = setInterval(() => {
      if (!document.hidden) presence();
      refresh();
    }, BEAT_MS);
    document.addEventListener('visibilitychange', presence);

    const stop = watchSnow(chatId!, peerId!, (d) => {
      peer = { here: !!d.here, seenAt: d.seenAt ?? Date.now() };
      refresh();
      if (!first && !document.hidden) {
        if (d.throwId && d.throwId !== lastThrow) {
          world.incoming = {
            id: d.throwId,
            size: Math.min(MAX_R, Math.max(READY, d.size || READY)),
            t0: performance.now(),
            tx: innerWidth * (0.25 + Math.random() * 0.5),
            ty: innerHeight * (0.35 + Math.random() * 0.3),
            x: innerWidth / 2,
            y: -40,
            r: 6,
          };
          say.current('Летит снежок! Нажмите на него, чтобы поймать');
        }
        if (d.replyId && d.replyId !== lastReply) say.current(d.caught ? 'Ваш снежок поймали!' : 'Прямое попадание!');
      }
      lastThrow = d.throwId;
      lastReply = d.replyId;
      first = false;
    });

    return () => {
      stop();
      clearInterval(beat);
      document.removeEventListener('visibilitychange', presence);
      void writeSnow(chatId!, myId!, { here: false });
      world.peerHere = false;
      world.incoming = null;
      setPeerHere(false);
    };
  }, [chatId, myId, peerId]);

  const ledgeRect = () => document.querySelector('[data-snow-ledge]')?.getBoundingClientRect() ?? null;

  const splash = () => {
    const x = innerWidth * (0.3 + Math.random() * 0.4);
    const y = innerHeight * (0.3 + Math.random() * 0.3);
    const dots = Array.from({ length: 90 }, (_, i) => {
      const a = Math.random() * Math.PI * 2;
      const d = i < 25 ? Math.random() * 50 : 40 + Math.random() * 170;
      return { x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, r: i < 25 ? 22 + Math.random() * 30 : 3 + Math.random() * 12 };
    });
    world.splat = { t0: performance.now(), dots };
    document.getElementById('root')?.animate(
      [0, -14, 12, -8, 5, 0].map((px) => ({ transform: `translateX(${px}px)` })),
      { duration: 420 }
    );
    navigator.vibrate?.(150);
  };

  const finishIncoming = (caught: boolean) => {
    const inc = world.incoming;
    if (!inc) return;
    world.incoming = null;
    if (caught) {
      const l = ledgeRect();
      balls.push(makeBall(l ? l.width * (0.3 + Math.random() * 0.4) : 100, -90, inc.size));
      say.current('Поймали! Теперь можно кинуть обратно');
    } else {
      splash();
    }
    if (canThrow) void writeSnow(chatId!, myId!, { here: true, replyId: inc.id, caught });
  };
  const finishRef = useRef(finishIncoming);
  finishRef.current = finishIncoming;

  // --- Рисование ---
  useEffect(() => {
    const canvas = canvasRef.current!;
    const g = canvas.getContext('2d')!;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      w = innerWidth;
      h = innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    addEventListener('resize', resize);

    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const flakes = Array.from({ length: calm ? 25 : innerWidth < 700 ? 60 : 110 }, () => ({
      x: Math.random() * innerWidth,
      y: Math.random() * innerHeight,
      r: 1 + Math.random() * 2.2,
      v: 18 + Math.random() * 35,
      p: Math.random() * 6,
    }));

    const addSnow = (i: number, amount: number) => {
      for (let d = -2; d <= 2; d++) {
        const j = i + d;
        if (j >= 0 && j < heap.length) heap[j] = Math.max(heap[j], Math.min(limit(j), heap[j] + amount * (1 - Math.abs(d) / 3)));
      }
    };

    // Забрать снег из столбиков под кругом; возвращает площадь
    const scoop = (x: number, reach: number, keep = 0.15) => {
      let taken = 0;
      for (let i = Math.max(0, Math.floor((x - reach - INSET) / STEP)); i <= Math.min(heap.length - 1, Math.ceil((x + reach - INSET) / STEP)); i++) {
        const part = Math.max(0, heap[i] - 2) * (1 - keep);
        heap[i] -= part;
        taken += part * STEP;
      }
      return taken;
    };
    const grow = (b: Ball, area: number) => (b.r = Math.min(MAX_R, Math.sqrt(b.r * b.r + area / 5)));
    const depthAt = (x: number) => heap[Math.floor((x - INSET) / STEP)] ?? 0;

    const burst = (b: Ball) => {
      for (let i = 0; i < 14; i++) {
        world.crumbs.push({ x: b.x, y: b.y, vx: (Math.random() - 0.5) * 320, vy: -Math.random() * 260, r: 1.5 + Math.random() * 3, life: 1 });
      }
    };
    // Снеговик рассыпается в сугроб
    const collapse = (top: Ball) => {
      const bottom = top.base!;
      const volume = (top.r ** 2 + bottom.r ** 2) * 3;
      const spread = bottom.r * 1.6;
      for (let i = 0; i < heap.length; i++) {
        const d = (INSET + i * STEP - bottom.x) / spread;
        if (Math.abs(d) < 3) heap[i] = Math.min(MOUND_DEPTH, heap[i] + (volume / (spread * 1.77)) * Math.exp(-d * d));
      }
      burst(top);
      burst(bottom);
      balls = balls.filter((b) => b !== top && b !== bottom);
    };

    // Поле ввода не закрыто окном настроек и т. п.
    const uncovered = (l: DOMRect) => {
      const el = document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
      return !!el?.closest('[data-snow-ledge]');
    };
    // Что под указателем: снежок или сугроб
    const hit = (cx: number, cy: number) => {
      const l = ledgeRect();
      if (!l || !uncovered(l)) return null;
      const x = cx - l.left;
      const y = cy - l.top;
      const ball = [...balls].reverse().find((b) => Math.hypot(b.x - x, b.y - y) <= b.r + 7);
      if (ball) return { l, x, y, ball };
      return x > 10 && x < l.width - 10 && y < 4 && y > -depthAt(x) - 6 && depthAt(x) > 3 ? { l, x, y, ball: undefined } : null;
    };

    const onDown = (e: PointerEvent) => {
      if (world.held || e.button > 0) return;
      const h = hit(e.clientX, e.clientY);
      if (!h) return;
      e.preventDefault();
      e.stopPropagation();
      let ball = h.ball;
      const snowman = ball && (ball.base ? ball : balls.find((b) => b.base === ball));
      if (snowman) return collapse(snowman);
      if (!ball) {
        if (balls.length >= 6) balls.shift();
        ball = makeBall(h.x, h.y, 5);
        grow(ball, scoop(h.x, 12));
        balls.push(ball);
      }
      world.held = { ball, pointer: e.pointerId, trail: [{ x: h.x, y: h.y, t: e.timeStamp }] };
      document.body.style.cursor = 'grabbing';
    };
    const onMove = (e: PointerEvent) => {
      const held = world.held;
      if (!held) {
        if (e.pointerType === 'mouse') document.body.style.cursor = hit(e.clientX, e.clientY) ? 'grab' : '';
        return;
      }
      const l = ledgeRect();
      if (!l || e.pointerId !== held.pointer) return;
      const b = held.ball;
      const x = e.clientX - l.left;
      let y = e.clientY - l.top;
      held.trail = [...held.trail.filter((p) => e.timeStamp - p.t < 90), { x, y, t: e.timeStamp }];
      // Снежок не проваливается сквозь поле ввода, а катится по нему и набирает снег
      if (x > 0 && x < l.width && y + b.r > -depthAt(x) && y < b.r + 30) {
        grow(b, scoop(x, b.r * 0.7));
        y = Math.min(y, 2 - b.r);
        b.angle += (x - b.x) / b.r;
      }
      b.x = x;
      b.y = y;
    };
    const onUp = (e: PointerEvent) => {
      const held = world.held;
      if (!held || e.pointerId !== held.pointer) return;
      world.held = null;
      document.body.style.cursor = '';
      const b = held.ball;
      const first = held.trail.find((p) => e.timeStamp - p.t < 90);
      const last = held.trail[held.trail.length - 1];
      const dt = first ? Math.max(0.016, (e.timeStamp - first.t) / 1000) : 1;
      b.vx = first ? Math.max(-1600, Math.min(1600, (last.x - first.x) / dt)) : 0;
      b.vy = first ? Math.max(-1800, Math.min(1600, (last.y - first.y) / dt)) : 0;
      const l = ledgeRect();
      // Сильный бросок вверх: снежок улетает собеседнику
      if (l && b.r >= READY && b.vy < -700 && canThrow && world.peerHere) {
        balls = balls.filter((o) => o !== b);
        world.flying = { x: l.left + b.x, y: l.top + b.y, vx: b.vx * 0.5, vy: Math.min(b.vy, -900), r: b.r };
        void writeSnow(chatId!, myId!, { here: true, throwId: crypto.randomUUID(), size: Math.round(b.r) });
      }
    };
    // Палец на снежке или сугробе не должен прокручивать страницу
    const onTouch = (e: TouchEvent) => {
      const t = e.touches[0];
      if (world.held || (t && hit(t.clientX, t.clientY))) e.preventDefault();
    };
    addEventListener('pointerdown', onDown, true);
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('touchstart', onTouch, { passive: false });
    addEventListener('touchmove', onTouch, { passive: false });

    const simulate = (dt: number, width: number, height: number, top: number) => {
      // Крутые склоны осыпаются
      for (let i = 0; i + 1 < heap.length; i++) {
        const diff = heap[i] - heap[i + 1];
        if (Math.abs(diff) > 2.5) {
          const flow = (diff - Math.sign(diff) * 2.5) * 0.2;
          heap[i] -= flow;
          heap[i + 1] += flow;
        }
      }
      for (const b of balls) {
        if (b === world.held?.ball) continue;
        if (b.base) {
          if (balls.includes(b.base) && b.base !== world.held?.ball) {
            b.x = b.base.x;
            b.y = b.base.y - (b.base.r + b.r) * 0.82;
            continue;
          }
          b.base = undefined;
        }
        b.vy += GRAVITY * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        const ground = 2 - depthAt(b.x) * 0.4;
        const onLedge = b.x > 0 && b.x < width && b.y - b.r < 0;
        if (onLedge && b.y + b.r > ground) {
          b.y = ground - b.r;
          b.vy = b.vy > 240 ? -b.vy * 0.28 : 0;
          b.vx += (depthAt(b.x - b.r) - depthAt(b.x + b.r)) * dt * 4;
          b.vx *= Math.pow(0.2, dt);
          if (Math.abs(b.vx) > 25) grow(b, scoop(b.x, b.r * 0.5, 0.5));
          else if (Math.abs(b.vx) < 6) b.vx = 0;
        }
        b.angle += (b.vx * dt) / b.r;
      }
      for (const a of balls) {
        for (const b of balls) {
          if (a === b || a.base || b.base || a === world.held?.ball || b === world.held?.ball || a.r > b.r) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const gap = Math.hypot(dx, dy) || 1;
          if (gap >= a.r + b.r) continue;
          // Меньший лёг сверху на больший: получился снеговик
          if (dy < 0 && Math.abs(dx) < b.r * 0.75 && !balls.some((o) => o.base === b)) {
            a.base = b;
            a.vx = a.vy = 0;
          } else {
            const push = (a.r + b.r - gap) / 2;
            a.x += (dx / gap) * push;
            b.x -= (dx / gap) * push;
            const mean = (a.vx + b.vx) / 2;
            a.vx = mean + (dx / gap) * 20;
            b.vx = mean - (dx / gap) * 20;
          }
        }
      }
      balls = balls.filter((b) => b === world.held?.ball || top + b.y < height + 60);
    };

    const drawBall = (x: number, y: number, r: number, angle: number, dark: boolean, lumps?: number[]) => {
      const n = lumps?.length ?? 14;
      const point = (i: number) => {
        const a = angle + (i / n) * Math.PI * 2;
        const rr = r * (lumps?.[i % n] ?? 1);
        return [x + Math.cos(a) * rr, y + Math.sin(a) * rr];
      };
      g.fillStyle = dark ? '#e8e9eb' : '#d3e3f5';
      g.beginPath();
      const mid = (i: number) => {
        const [ax, ay] = point(i);
        const [bx, by] = point(i + 1);
        return [(ax + bx) / 2, (ay + by) / 2];
      };
      g.moveTo(mid(0)[0], mid(0)[1]);
      for (let i = 1; i <= n; i++) {
        const [px, py] = point(i);
        const [mx, my] = mid(i);
        g.quadraticCurveTo(px, py, mx, my);
      }
      g.fill();
      if (!dark) {
        g.strokeStyle = '#8fabce';
        g.lineWidth = 1;
        g.stroke();
      }
    };

    const drawFace = (x: number, y: number, r: number) => {
      g.fillStyle = '#2b2d33';
      for (const side of [-1, 1]) {
        g.beginPath();
        g.arc(x + side * r * 0.33, y - r * 0.18, r * 0.11, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#f08a3c';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + r * 0.7, y + r * 0.18);
      g.lineTo(x, y + r * 0.24);
      g.fill();
    };

    // Открытые окна: снег идёт позади них, поэтому внутри их границ снежинки не рисуются
    let windows: DOMRect[] = [];
    let measured = 0;
    const measure = () => {
      windows = [...document.querySelectorAll('.fixed[class*="z-"], .fixed[class*="z-"] > *')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ el, r }) => r.width > 200 && r.height > 120 &&
          (el.classList.contains('glass-panel') || r.width < innerWidth - 8 || r.height < innerHeight - 8))
        .map(({ r }) => r);
    };
    const behind = (x: number, y: number) => windows.some((r) => x > r.left && x < r.right && y > r.top && y < r.bottom);

    let frame = 0;
    let prev = performance.now();
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      g.clearRect(0, 0, w, h);
      const dark = document.documentElement.classList.contains('dark');
      const snowColor = dark ? 'rgba(255,255,255,0.85)' : 'rgba(143,176,214,0.85)';
      const l = ledgeRect();
      // Открыто окно (настройки и т. п.): снег не должен рисоваться поверх него
      const covered = pausedRef.current || (!!l && !uncovered(l));
      const cols = l ? Math.max(0, Math.floor((l.width - INSET * 2) / STEP)) : 0;
      if (l) simulate(dt, l.width, h, l.top);
      const left = l ? l.left + INSET : 0;
      if (l && heap.length !== cols) heap = Array.from({ length: cols }, (_, i) => heap[i] || 0);
      // Сугроб растёт и без «прямых попаданий» снежинок: примерно за минуту
      if (cols) {
        for (let n = 0; n < 3; n++) {
          const i = Math.floor(Math.random() * cols);
          if (heap[i] < limit(i)) addSnow(i, dt * 12);
        }
      }

      g.fillStyle = snowColor;
      if (now - measured > 120) {
        measured = now;
        measure();
      }
      for (const f of flakes) {
        f.y += f.v * dt;
        f.x += Math.sin(now / 900 + f.p) * 12 * dt;
        const i = l ? Math.floor((f.x - left) / STEP) : -1;
        const landed = l && i >= 0 && i < cols && f.y >= l.top - heap[i] && f.y < l.top + 3;
        if (landed) addSnow(i, f.r * 0.5);
        if (landed || f.y > h) {
          f.y = -5;
          f.x = Math.random() * w;
        }
        if (behind(f.x, f.y)) continue;
        g.beginPath();
        g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        g.fill();
      }

      if (l && cols && !covered) {
        // Пышная шапка со сглаженным краем и скруглёнными концами
        g.fillStyle = dark ? '#e8e9eb' : '#d3e3f5';
        g.beginPath();
        g.moveTo(left - 8, l.top + 4);
        g.quadraticCurveTo(left - 5, l.top + 2 - heap[0], left, l.top + 2 - heap[0]);
        for (let i = 1; i < cols; i++) {
          const x = left + (i - 0.5) * STEP;
          g.quadraticCurveTo(left + (i - 1) * STEP, l.top + 2 - heap[i - 1], x, l.top + 2 - (heap[i - 1] + heap[i]) / 2);
        }
        const end = left + cols * STEP;
        g.quadraticCurveTo(end + 5, l.top + 2 - heap[cols - 1], end + 8, l.top + 4);
        g.fill();
      }

      let hintText = '';
      if (l && !covered) {
        for (const b of balls) {
          drawBall(l.left + b.x, l.top + b.y, b.r, b.angle, dark, b.lumps);
          if (b.base) drawFace(l.left + b.x, l.top + b.y, b.r);
        }
        const held = world.held?.ball;
        if (held && held.r >= READY && canThrow) {
          hintText = world.peerHere ? 'Резко махните вверх и отпустите, чтобы кинуть в собеседника' : 'Собеседник сейчас не в этом чате';
        }
      }
      for (const c of world.crumbs) {
        c.vy += GRAVITY * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.life -= dt * 1.4;
        if (l && !covered && c.life > 0) drawBall(l.left + c.x, l.top + c.y, c.r * c.life, 0, dark);
      }
      world.crumbs = world.crumbs.filter((c) => c.life > 0);
      if (hintText !== world.hint) {
        world.hint = hintText;
        setHint(hintText);
      }

      // Мой снежок улетает вдаль
      const fly = world.flying;
      if (fly) {
        fly.x += fly.vx * dt;
        fly.y += fly.vy * dt;
        fly.r *= 1 - dt * 1.3;
        drawBall(fly.x, fly.y, fly.r, now / 80, dark);
        if (fly.y < -40 || fly.r < 3) world.flying = null;
      }

      // Чужой снежок летит «в экран»: растёт, его можно поймать
      const inc = world.incoming;
      const grab = catchRef.current;
      if (grab) grab.style.display = 'none';
      if (inc) {
        const t = (now - inc.t0) / 2600;
        if (t >= 1) finishRef.current(false);
        else {
          inc.x = w / 2 + (inc.tx - w / 2) * t;
          inc.y = -20 + (inc.ty + 20) * t - Math.sin(t * Math.PI) * 60;
          inc.r = 8 + t * t * 80;
          drawBall(inc.x, inc.y, inc.r, t * 12, dark);
          if (grab) {
            const size = Math.max(72, inc.r * 2 + 24);
            Object.assign(grab.style, { display: 'block', width: `${size}px`, height: `${size}px`, left: `${inc.x - size / 2}px`, top: `${inc.y - size / 2}px` });
          }
        }
      }

      // Клякса на «стекле» тает и сползает
      const splat = world.splat;
      if (splat) {
        const age = (now - splat.t0) / 4000;
        if (age >= 1) world.splat = null;
        else {
          g.globalAlpha = 0.92 * (1 - age * age);
          g.fillStyle = dark ? '#eaf2fc' : '#c9dcf2';
          for (const d of splat.dots) {
            g.beginPath();
            g.arc(d.x, d.y + age * age * d.r * 3, d.r * (1 - age * 0.35), 0, Math.PI * 2);
            g.fill();
          }
          g.globalAlpha = 1;
        }
      }
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('resize', resize);
      removeEventListener('pointerdown', onDown, true);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('touchstart', onTouch);
      removeEventListener('touchmove', onTouch);
      world.held = null;
      document.body.style.cursor = '';
    };
  }, [canThrow]);

  const bubble = toast || hint;
  // Вне дерева приложения: чужие transform и слои не сдвигают снег
  return createPortal(
    <>
      <canvas ref={canvasRef} aria-hidden className="fixed inset-0 z-[90] pointer-events-none" style={{ width: '100%', height: '100%' }} />
      <button ref={catchRef} type="button" aria-label="Поймать снежок" onPointerDown={() => finishIncoming(true)} className="fixed z-[92] hidden rounded-full cursor-pointer touch-none" />
      {bubble && (toast || peerHere || hint) && (
        <div role="status" className="fixed z-[92] left-1/2 -translate-x-1/2 bottom-32 max-w-[90vw] w-max px-4 py-2 rounded-2xl bg-black/80 text-white text-xs text-center pointer-events-none shadow-lg">
          ❄ {bubble}
        </div>
      )}
    </>,
    document.body
  );
}
