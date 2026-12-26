// Новогодний снег: падает поверх приложения, оседает на поле ввода (элемент с data-snow-ledge),
// скатывается указателем в снежок, а снежок можно запустить в собеседника «из рогатки».

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isSnowSeason, useSnowEnabled } from '../lib/snowSetting';
import { watchSnow, writeSnow } from '../services/snow';

interface Props {
  chatId?: string;
  myId?: string;
  peerId?: string | null; // только личный чат
}

const STEP = 4; // ширина столбика сугроба, px
const MAX_DEPTH = 15;
const READY = 14; // радиус, с которого снежок можно кинуть
const MAX_R = 26;
const ALIVE_MS = 3 * 60 * 1000;
const BEAT_MS = 90 * 1000;

// Сугроб переживает переключение чатов
let heap: number[] = [];

export function Snow(props: Props) {
  const [enabled] = useSnowEnabled();
  if (!enabled || !isSnowSeason()) return null;
  return <SnowScene {...props} />;
}

function SnowScene({ chatId, myId, peerId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const catchRef = useRef<HTMLButtonElement>(null);
  const [hint, setHint] = useState('');
  const [toast, setToast] = useState('');
  const [peerHere, setPeerHere] = useState(false);
  const canThrow = !!(chatId && myId && peerId);

  // Всё, что меняется каждый кадр, живёт здесь, а не в состоянии React
  const world = useRef({
    ball: null as null | { x: number; r: number; angle: number },
    aim: null as null | { sx: number; sy: number; dx: number; dy: number },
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
      world.ball = { x: l ? l.width / 2 : 100, r: inc.size, angle: 0 };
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
        if (j >= 0 && j < heap.length) heap[j] = Math.min(MAX_DEPTH, heap[j] + amount * (1 - Math.abs(d) / 3));
      }
    };

    // Провели указателем по сугробу: снег уходит из столбиков в снежок
    let lastX: number | null = null;
    const onMove = (e: PointerEvent) => {
      if (world.aim || e.target === handleRef.current) return;
      const l = ledgeRect();
      if (!l || e.clientY < l.top - 30 || e.clientY > l.top + 18 || e.clientX < l.left || e.clientX > l.right) {
        lastX = null;
        return;
      }
      const x = e.clientX - l.left;
      const moved = lastX === null ? 0 : Math.abs(x - lastX);
      lastX = x;
      if (!moved) return;
      const reach = 8 + (world.ball?.r ?? 0);
      let taken = 0;
      for (let i = Math.max(0, Math.floor((x - reach) / STEP)); i <= Math.min(heap.length - 1, Math.ceil((x + reach) / STEP)); i++) {
        taken += heap[i] * STEP;
        heap[i] = 0;
      }
      if (!taken && (!world.ball || Math.abs(world.ball.x - x) > reach + 6)) return;
      const ball = world.ball ?? { x, r: 3, angle: 0 };
      ball.angle += (x - ball.x) / Math.max(6, ball.r);
      ball.x = x;
      ball.r = Math.min(MAX_R, Math.sqrt(ball.r * ball.r + taken / 6));
      world.ball = ball;
    };
    addEventListener('pointermove', onMove);

    const drawBall = (x: number, y: number, r: number, angle: number, dark: boolean) => {
      const fill = g.createRadialGradient(x - r / 3, y - r / 3, r / 6, x, y, r);
      fill.addColorStop(0, '#ffffff');
      fill.addColorStop(1, '#b7cde6');
      g.fillStyle = fill;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      if (!dark) {
        g.strokeStyle = '#8fabce';
        g.lineWidth = 1;
        g.stroke();
      }
      g.fillStyle = 'rgba(120,150,190,0.45)';
      for (let i = 0; i < 4; i++) {
        const a = angle + i * 1.7;
        g.beginPath();
        g.arc(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.09, 0, Math.PI * 2);
        g.fill();
      }
    };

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
      const cols = l ? Math.max(0, Math.floor((l.width - 36) / STEP)) : 0;
      const left = l ? l.left + 18 : 0; // углы поля скруглены, по краям снег не держится
      if (l && heap.length !== cols) heap = Array.from({ length: cols }, (_, i) => heap[i] || 0);
      // Сугроб растёт и без «прямых попаданий» снежинок: примерно за минуту
      if (cols) for (let n = 0; n < 2; n++) addSnow(Math.floor(Math.random() * cols), dt * 9);

      g.fillStyle = snowColor;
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
        g.beginPath();
        g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        g.fill();
      }

      if (l && cols) {
        g.fillStyle = dark ? '#eef4fc' : '#c3d8ef';
        g.beginPath();
        g.moveTo(left - 6, l.top + 2);
        for (let i = 0; i < cols; i++) g.lineTo(left + i * STEP, l.top + 2 - heap[i]);
        g.lineTo(left + cols * STEP + 6, l.top + 2);
        g.fill();
      }

      // Снежок на поле ввода или в «рогатке»
      let hintText = '';
      const ball = world.ball;
      const handle = handleRef.current;
      if (handle) handle.style.display = 'none';
      if (ball && l) {
        const bx = l.left + Math.max(ball.r, Math.min(l.width - ball.r, ball.x));
        const by = l.top - ball.r + 2;
        const dx = world.aim?.dx ?? 0;
        const dy = world.aim?.dy ?? 0;
        if (world.aim) {
          g.strokeStyle = snowColor;
          g.setLineDash([3, 7]);
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(bx - dx * 3, by - dy * 3);
          g.stroke();
          g.setLineDash([]);
        }
        drawBall(bx + dx, by + dy, ball.r, ball.angle, dark);
        if (ball.r >= READY && canThrow) {
          hintText = !world.peerHere
            ? 'Собеседник сейчас не в этом чате'
            : world.aim
              ? 'Отпустите, чтобы бросить'
              : 'Потяните снежок вниз и отпустите, чтобы кинуть в собеседника';
          if (handle && world.peerHere) {
            const size = ball.r * 2 + 16;
            Object.assign(handle.style, { display: 'block', width: `${size}px`, height: `${size}px`, left: `${bx - size / 2}px`, top: `${by - size / 2}px` });
          }
        }
      }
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
      removeEventListener('pointermove', onMove);
    };
  }, [canThrow]);

  // --- Бросок ---
  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    world.aim = { sx: e.clientX, sy: e.clientY, dx: 0, dy: 0 };
  };
  const move = (e: React.PointerEvent) => {
    const a = world.aim;
    if (!a) return;
    a.dx = Math.max(-80, Math.min(80, e.clientX - a.sx));
    a.dy = Math.max(-20, Math.min(90, e.clientY - a.sy));
  };
  const up = () => {
    const a = world.aim;
    const ball = world.ball;
    const l = ledgeRect();
    world.aim = null;
    if (!a || !ball || !l || a.dy < 25 || !world.peerHere) return;
    world.flying = { x: l.left + ball.x + a.dx, y: l.top - ball.r + a.dy, vx: -a.dx * 9, vy: -500 - a.dy * 8, r: ball.r };
    world.ball = null;
    void writeSnow(chatId!, myId!, { here: true, throwId: crypto.randomUUID(), size: Math.round(ball.r) });
  };

  const bubble = toast || hint;
  // Вне дерева приложения: чужие transform и слои не сдвигают снег
  return createPortal(
    <>
      <canvas ref={canvasRef} aria-hidden className="fixed inset-0 z-[90] pointer-events-none" style={{ width: '100%', height: '100%' }} />
      <button
        ref={handleRef}
        type="button"
        aria-label="Кинуть снежок"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (world.aim = null)}
        className="fixed z-[91] hidden rounded-full cursor-grab active:cursor-grabbing touch-none"
      />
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
