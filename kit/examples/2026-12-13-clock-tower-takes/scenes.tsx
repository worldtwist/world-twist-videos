import React from 'react';
import * as THREE from 'three';
import {Blocky, CAST, Expr, Look, Pose} from './Blocky';
import {clamp, easeOut, kf, kf3, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night';
  focus: V3;
  node: React.ReactNode;
  dark?: number;
  black?: number;
  noMoon?: boolean;
  hideTable?: boolean;
}

// 2026-12-13 "at midnight, the clock tower takes one kid": a clock tower with a face (eyes, grin),
// its hands point at the kid it wants, a glowing clock dial on the ground under that kid, a little door.
const PI = Math.PI;
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({walk: (t * speed * 2.3) / Math.max(0.5, scale), walkAmp: amp});
const runPose = (t: number, speed: number, scale: number): Pose => ({...walkPose(t, speed, scale, 1.3), lean: 0.16});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const shake = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 24 + seed) * 0.015, headTilt: Math.sin(t * 19 + seed) * 0.03});
const laugh = (t: number, seed = 0): Pose => ({
  bob: Math.abs(Math.sin(t * 16 + seed)) * 0.16,
  headNod: -0.25 + Math.sin(t * 16 + seed) * 0.05,
  armL: [-0.55, 0, -0.35],
  armR: [-0.55, 0, 0.35],
});
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const faceTo = (a: V3, b: V3) => Math.atan2(b[0] - a[0], b[2] - a[2]);

/** camera at pos, looking so that `target` shows at screen pixel (px, py) of 1080x1920 (fov 50) */
const F_PX = 960 / Math.tan((25 * PI) / 180);
const aim = (pos: V3, target: V3, py: number, px = 540) => {
  const d = [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]];
  const yaw = Math.atan2(d[0], d[2]) + Math.atan((px - 540) / F_PX);
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) - Math.atan((960 - py) / F_PX);
  const look: V3 = [pos[0] + Math.sin(yaw) * Math.cos(pitch) * 10, pos[1] + Math.sin(pitch) * 10 - 0.4, pos[2] + Math.cos(yaw) * Math.cos(pitch) * 10];
  return {pos, look};
};

// ---------------------------------------------------------------- textures
const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const softTex = (rgb: string, size = 128) =>
  canvasTex(size, size, (g) => {
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, `rgba(${rgb},1)`);
    gr.addColorStop(0.3, `rgba(${rgb},0.5)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
  });

// ---------------------------------------------------------------- the clock face
interface Face {
  eyes: number; // 0 closed .. 1 open
  lx: number; // pupils -1 left .. 1 right
  ly: number; // -1 down .. 1 up
  grin: number; // 0 .. 1
  m: number; // minute hand angle (rad, 0 = twelve, clockwise)
  h: number; // hour hand angle
}
const faceCache = new Map<string, THREE.MeshBasicMaterial>();
const q = (x: number, n = 10) => Math.round(x * n) / n;
const faceMat = (s: Face) => {
  const st = {eyes: q(clamp(s.eyes), 12), lx: q(s.lx, 5), ly: q(s.ly, 5), grin: q(clamp(s.grin), 6), m: q(s.m, 20), h: q(s.h, 20)};
  const key = `${st.eyes}|${st.lx}|${st.ly}|${st.grin}|${st.m}|${st.h}`;
  let mt = faceCache.get(key);
  if (mt) return mt;
  const tex = canvasTex(512, 512, (g) => {
    const R = 246;
    g.translate(256, 256);
    const gr = g.createRadialGradient(0, -30, 30, 0, 0, R);
    gr.addColorStop(0, '#fff6d2');
    gr.addColorStop(0.75, '#f0dfa4');
    gr.addColorStop(1, '#c9b376');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, R, 0, PI * 2);
    g.fill();
    g.lineWidth = 16;
    g.strokeStyle = '#2a2131';
    g.beginPath();
    g.arc(0, 0, R - 9, 0, PI * 2);
    g.stroke();
    // twelve ticks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * PI * 2;
      const big = i % 3 === 0;
      g.save();
      g.rotate(a);
      g.fillStyle = '#2a2131';
      g.fillRect(big ? -9 : -5, -R + 22, big ? 18 : 10, big ? 40 : 26);
      g.restore();
    }
    // eyes
    const EY = -62;
    [-92, 92].forEach((ex) => {
      const hh = 56 * st.eyes;
      if (st.eyes < 0.08) {
        g.strokeStyle = '#2a2131';
        g.lineWidth = 12;
        g.lineCap = 'round';
        g.beginPath();
        g.arc(ex, EY - 16, 42, 0.25 * PI, 0.75 * PI);
        g.stroke();
        return;
      }
      g.save();
      g.beginPath();
      g.ellipse(ex, EY, 52, Math.max(6, hh), 0, 0, PI * 2);
      g.fillStyle = '#140f18';
      g.fill();
      g.clip();
      const px = ex + st.lx * 20;
      const py = EY - st.ly * 18;
      const pg = g.createRadialGradient(px, py, 0, px, py, 40);
      pg.addColorStop(0, 'rgba(255,255,225,1)');
      pg.addColorStop(0.35, 'rgba(255,196,70,1)');
      pg.addColorStop(0.7, 'rgba(255,110,20,0.55)');
      pg.addColorStop(1, 'rgba(200,60,0,0)');
      g.fillStyle = pg;
      g.fillRect(ex - 70, EY - 70, 140, 140);
      g.restore();
      g.strokeStyle = '#2a2131';
      g.lineWidth = 11;
      g.lineCap = 'round';
      const sd = ex < 0 ? -1 : 1;
      g.beginPath();
      g.moveTo(ex - sd * 54, EY - 56 - 6 * st.eyes);
      g.lineTo(ex + sd * 46, EY - 44 - 22 * st.eyes);
      g.stroke();
    });
    // grin
    const w = 60 + 95 * st.grin;
    const my = 112;
    g.fillStyle = '#1d1622';
    g.beginPath();
    g.moveTo(-w, my - 24 * st.grin);
    g.quadraticCurveTo(0, my + 34 + 50 * st.grin, w, my - 24 * st.grin);
    g.quadraticCurveTo(0, my + 10 + 18 * st.grin, -w, my - 24 * st.grin);
    g.fill();
    if (st.grin > 0.4) {
      g.fillStyle = '#fbf1cf';
      const n = 7;
      for (let i = 0; i < n; i++) {
        const x = -w * 0.7 + (i / (n - 1)) * w * 1.4;
        const k = x / w;
        const yTop = my - 24 * st.grin + (10 + 18 * st.grin + 26 * st.grin) * (1 - k * k) * 0.5;
        g.fillRect(x - 8, yTop - 2, 16, 14 * st.grin);
      }
    }
    // hands (drawn on top)
    const hand = (a: number, L: number, wd: number) => {
      g.save();
      g.rotate(a);
      g.fillStyle = '#1b1420';
      g.beginPath();
      g.moveTo(-wd / 2, 24);
      g.lineTo(wd / 2, 24);
      g.lineTo(wd / 2, -L + 34);
      g.lineTo(wd * 1.6, -L + 34);
      g.lineTo(0, -L);
      g.lineTo(-wd * 1.6, -L + 34);
      g.lineTo(-wd / 2, -L + 34);
      g.closePath();
      g.fill();
      g.restore();
    };
    hand(st.h, 128, 16);
    hand(st.m, 200, 11);
    g.fillStyle = '#1b1420';
    g.beginPath();
    g.arc(0, 0, 20, 0, PI * 2);
    g.fill();
    g.fillStyle = '#e8b64a';
    g.beginPath();
    g.arc(0, 0, 8, 0, PI * 2);
    g.fill();
  });
  mt = new THREE.MeshBasicMaterial({map: tex, transparent: true, fog: false, toneMapped: false});
  faceCache.set(key, mt);
  return mt;
};

// ---------------------------------------------------------------- the clock tower (across the road)
const TX = -17.5; // tower centre x
const TZ = -12.5;
const FX = -14.96; // front face (facing the street, +x)
const CY = 14.0; // clock centre height
const CR = 2.3; // clock radius
const CLOCK: V3 = [FX, CY, TZ];
const DOOR: V3 = [FX, 10.55, TZ]; // the little door under the clock
const LEDGE: V3 = [FX + 0.42, 9.72, TZ];
const stone = new THREE.MeshStandardMaterial({color: '#4c4757', roughness: 0.92});
const trim = new THREE.MeshStandardMaterial({color: '#2c2834', roughness: 0.9});
const roofM = new THREE.MeshStandardMaterial({color: '#2a2238', roughness: 0.8});
const winM = new THREE.MeshStandardMaterial({color: '#ffcf6e', emissive: '#ffae3d', emissiveIntensity: 1.3});
const doorM = new THREE.MeshStandardMaterial({color: '#5a2f22', roughness: 0.8});
const insideM = new THREE.MeshBasicMaterial({color: '#c98a34', toneMapped: false, fog: false});
const haloMat = new THREE.SpriteMaterial({map: softTex('255,205,120'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, opacity: 0.5});
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CONE = new THREE.ConeGeometry(1, 1, 4);
const PLANE = new THREE.PlaneGeometry(1, 1);
const Bx: React.FC<{p: V3; s: V3; m: THREE.Material; r?: V3}> = ({p, s, m, r}) => <mesh geometry={BOX} material={m} position={p} scale={s} rotation={r ?? [0, 0, 0]} castShadow receiveShadow />;

const Tower: React.FC<{face: Face; door?: number; glow?: number}> = ({face, door = 0, glow = 1}) => (
  <group>
    <Bx p={[TX, 0.6, TZ]} s={[6.2, 1.2, 6.2]} m={trim} />
    <Bx p={[TX, 9.0, TZ]} s={[5, 17, 5]} m={stone} />
    <Bx p={[TX, 11.6, TZ]} s={[5.3, 0.35, 5.3]} m={trim} />
    <Bx p={[TX, 16.75, TZ]} s={[5.4, 0.4, 5.4]} m={trim} />
    <Bx p={[TX, 17.6, TZ]} s={[5.8, 1.3, 5.8]} m={stone} />
    <mesh geometry={CONE} material={roofM} position={[TX, 21.0, TZ]} scale={[4.4, 5.6, 4.4]} rotation-y={PI / 4} castShadow />
    <Bx p={[TX, 24.2, TZ]} s={[0.18, 1.6, 0.18]} m={trim} />
    {/* two lit windows low on the front */}
    <Bx p={[FX + 0.01, 5.0, TZ - 1.1]} s={[0.1, 1.3, 0.7]} m={winM} />
    <Bx p={[FX + 0.01, 5.0, TZ + 1.1]} s={[0.1, 1.3, 0.7]} m={winM} />
    {/* big door at the bottom */}
    <Bx p={[FX + 0.02, 1.9, TZ]} s={[0.12, 2.6, 1.6]} m={doorM} />
    {/* the clock */}
    <Bx p={[FX + 0.02, CY, TZ]} s={[0.1, CR * 2 + 0.3, CR * 2 + 0.3]} m={trim} />
    <mesh geometry={PLANE} material={faceMat(face)} position={[FX + 0.09, CY, TZ]} rotation-y={PI / 2} scale={[CR * 2, CR * 2, 1]} />
    {glow > 0 && <sprite material={haloMat} position={[FX + 0.3, CY, TZ]} scale={[CR * 4.2 * glow, CR * 4.2 * glow, 1]} />}
    <pointLight position={[FX + 3.5, CY - 1, TZ]} color="#ffc777" intensity={90 * glow} distance={18} decay={2} />
    {/* the little door: frame, glowing inside, panel on a hinge, ledge */}
    <Bx p={[FX + 0.03, DOOR[1] + 1.0, TZ]} s={[0.16, 0.2, 1.5]} m={trim} />
    <mesh geometry={PLANE} material={insideM} position={[FX + 0.05, DOOR[1], TZ]} rotation-y={PI / 2} scale={[1.2, 1.7, 1]} visible={door > 0.02} />
    <group position={[FX + 0.12, DOOR[1], TZ + 0.62]} rotation-y={-door * 1.9}>
      <Bx p={[0, 0, -0.62]} s={[0.1, 1.75, 1.24]} m={doorM} />
    </group>
    {door > 0.02 && <pointLight position={[FX + 1.2, DOOR[1], TZ]} color="#ffc45e" intensity={6 * door} distance={5} decay={2} />}
    <Bx p={LEDGE} s={[0.85, 0.14, 1.7]} m={trim} />
  </group>
);

// ---------------------------------------------------------------- the glowing clock dial on the ground
const ringTex = canvasTex(512, 512, (g) => {
  g.translate(256, 256);
  const gr = g.createRadialGradient(0, 0, 150, 0, 0, 250);
  gr.addColorStop(0, 'rgba(255,190,80,0)');
  gr.addColorStop(0.55, 'rgba(255,200,90,0.9)');
  gr.addColorStop(0.68, 'rgba(255,230,160,1)');
  gr.addColorStop(0.8, 'rgba(255,170,60,0.6)');
  gr.addColorStop(1, 'rgba(255,140,40,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 250, 0, PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,225,150,1)';
  for (let i = 0; i < 12; i++) {
    g.save();
    g.rotate((i / 12) * PI * 2);
    g.fillRect(-7, -150, 14, i % 3 === 0 ? 46 : 28);
    g.restore();
  }
  const inner = g.createRadialGradient(0, 0, 0, 0, 0, 150);
  inner.addColorStop(0, 'rgba(255,200,100,0.35)');
  inner.addColorStop(1, 'rgba(255,200,100,0.05)');
  g.fillStyle = inner;
  g.beginPath();
  g.arc(0, 0, 150, 0, PI * 2);
  g.fill();
});
const handTex = canvasTex(64, 256, (g) => {
  g.fillStyle = 'rgba(255,235,170,1)';
  g.fillRect(26, 40, 12, 216);
  g.beginPath();
  g.moveTo(10, 50);
  g.lineTo(32, 0);
  g.lineTo(54, 50);
  g.fill();
});
const pulseTex = canvasTex(256, 256, (g) => {
  g.translate(128, 128);
  const gr = g.createRadialGradient(0, 0, 90, 0, 0, 126);
  gr.addColorStop(0, 'rgba(255,210,120,0)');
  gr.addColorStop(0.6, 'rgba(255,220,140,1)');
  gr.addColorStop(1, 'rgba(255,180,60,0)');
  g.fillStyle = gr;
  g.fillRect(-128, -128, 256, 256);
});
const ringMat = new THREE.MeshBasicMaterial({map: ringTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false});
const handMat = new THREE.MeshBasicMaterial({map: handTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false});
const pulseMats = Array.from({length: 4}, () => new THREE.MeshBasicMaterial({map: pulseTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false}));
const Dial: React.FC<{at: V3; t: number; power?: number; r?: number; spin?: number}> = ({at, t, power = 1, r = 1.35, spin = 2.5}) => {
  if (power <= 0.01) return null;
  ringMat.opacity = power;
  handMat.opacity = power;
  return (
    <>
      <mesh geometry={PLANE} material={ringMat} position={[at[0], 0.1, at[2]]} rotation={[-PI / 2, 0, t * 0.6]} scale={[r * 2.05, r * 2.05, 1]} />
      <group position={[at[0], 0.11, at[2]]} rotation={[0, -t * spin, 0]}>
        <mesh geometry={PLANE} material={handMat} position={[0, 0, -r * 0.3]} rotation-x={-PI / 2} scale={[r * 0.16, r * 0.62, 1]} />
      </group>
      <pointLight position={[at[0], 0.6, at[2]]} color="#ffb85a" intensity={14 * power} distance={4.5} decay={2} />
    </>
  );
};
/** expanding rings of light at each chime */
const Pulses: React.FC<{at: V3; t: number; times: number[]}> = ({at, t, times}) => (
  <>
    {times.map((te, i) => {
      const dt = t - te;
      if (dt < 0 || dt > 0.9) return null;
      const m = pulseMats[i % 4];
      m.opacity = (1 - dt / 0.9) * 0.9;
      const s = 2.6 + dt * 9;
      return <mesh key={i} geometry={PLANE} material={m} position={[at[0], 0.13 + i * 0.002, at[2]]} rotation-x={-PI / 2} scale={[s, s, 1]} />;
    })}
  </>
);
const flashMat = new THREE.SpriteMaterial({map: softTex('255,225,160'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false});
const Flash: React.FC<{t: number; te: number; at: V3; s?: number}> = ({t, te, at, s = 1}) => {
  const dt = t - te;
  if (dt < 0 || dt > 0.6) return null;
  flashMat.opacity = 1 - dt / 0.6;
  return <sprite material={flashMat} position={at} scale={[s * (1.5 + dt * 6), s * (1.5 + dt * 6), 1]} />;
};

// ---------------------------------------------------------------- the street (kids on the road in front of the tower)
const S: Record<string, number> = {leo: 0.58, ben: 0.6, zoe: 0.56, sam: 0.62, mia: 0.6, newkid: 0.6};
const P: Record<string, V3> = {
  ben: [-10.7, 0, -12.3],
  leo: [-8.1, 0, -13.9],
  zoe: [-8.9, 0, -10.3],
  sam: [-7.4, 0, -11.4],
  mia: [-9.5, 0, -15.0],
  newkid: [-7.1, 0, -14.9],
};
const leoClock: Look = {key: 'leoclock', skin: '#7d8396', top: 'hoodie', c1: '#2c3854', c2: '#8a90a2', bottom: 'jeans', shoes: '#8a90a2', hair: 'messy', hairColor: '#2a2430', longSleeves: true, glowEyes: '#ffd36a'} as Look;
const kidAt = (k: string, t: number, seed: number, ex: Expr, extra: Pose = {}, at?: V3, rot?: number) => {
  const p = at ?? P[k];
  return <Blocky key={k} look={(CAST as any)[k]} pos={p} rotY={rot ?? faceTo(p, [FX, 0, TZ])} scale={S[k]} pose={{...idle(t, seed), ...extra}} expr={ex} />;
};
const lookUp: Pose = {headNod: -0.35};

// ---------- 1. hook: the clock opens its glowing eyes, its hands spin to midnight ----------
const hook = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [1.6, 1.0, -12.2]], [3.8, [1.0, 1.05, -12.3]]]), CLOCK, 770);
  const face: Face = {
    eyes: kf(t, [[0, 0.4], [0.3, 1]]),
    lx: kf(t, [[0, 0.5], [1.4, -0.3], [3.8, 0.2]]),
    ly: -0.8,
    grin: kf(t, [[0, 0.35], [2.3, 0.4], [2.7, 1]]),
    m: kf(t, [[0, -5.2], [1.35, 0]], easeOut),
    h: kf(t, [[0, -1.1], [1.35, 0]], easeOut),
  };
  return {
    cam,
    focus: [-6, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        {kidAt('zoe', t, 1, 'scared', {...shake(t, 1), ...lookUp}, [-6.3, 0, -10.2], -1.0)}
        {kidAt('sam', t, 2, 'scared', {...shake(t, 2), ...lookUp}, [-5.6, 0, -14.3], -2.1)}
        {kidAt('mia', t, 3, 'shock', lookUp, [-8.6, 0, -14.9], -2.0)}
        {kidAt('ben', t, 4, 'shock', lookUp, [-9.2, 0, -11.3], -1.2)}
      </>
    ),
  };
};

// ---------- 2. its hands point at the one it wants (the dial searches the kids) ----------
const handsS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-0.6, 1.3, -12.9]], [2.2, [-1.2, 1.35, -13.0]]]), CLOCK, 680, 540);
  const sw = kf(t, [[0, 0], [0.7, 1], [1.4, 0.35], [2.2, 0.8]]);
  const at = mix3([-4.5, 0, -10.6], [-6.8, 0, -15.0], sw);
  const face: Face = {eyes: 1, lx: mix(0.6, -0.6, sw), ly: -1, grin: 0.8, m: mix(2.5, 3.8, sw), h: mix(2.9, 3.4, sw)};
  return {
    cam,
    focus: [-6, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        {kidAt('zoe', t, 1, 'scared', shake(t, 1))}
        {kidAt('sam', t, 2, 'scared', shake(t, 2))}
        {kidAt('mia', t, 3, 'scared', shake(t, 3))}
        {kidAt('newkid', t, 5, 'scared', shake(t, 5))}
        {kidAt('leo', t, 6, 'scared', {...shake(t, 6), armL: [-1.2, 0, -0.3], armR: [-1.2, 0, 0.3]})}
        {kidAt('ben', t, 4, 'sus', {}, undefined, faceTo(P.ben, P.leo))}
      </>
    ),
  };
};

// ---------- 3. Ben laughed at Leo for being scared ----------
const laughS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-2.2, 2.3, -7.6]], [2.2, [-2.4, 2.3, -8.0]]]), [-9.4, 1.9, -13.1], 960, 540);
  const face: Face = {eyes: 1, lx: 0.2, ly: -1, grin: 0.8, m: 3.0, h: 0};
  return {
    cam,
    focus: [-6, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        {kidAt('leo', t, 6, 'scared', {...shake(t, 6), armL: [-1.3, 0, -0.35], armR: [-1.3, 0, 0.35], headNod: 0.15}, undefined, faceTo(P.leo, P.ben) + 0.5)}
        <Blocky look={CAST.ben} pos={P.ben} rotY={faceTo(P.ben, P.leo) + 0.35} scale={S.ben} pose={{...laugh(t), armR: [-1.5, 0, 0.1]}} expr="laugh" />
      </>
    ),
  };
};

// ---------- 4. then the hands pointed at Ben (over his shoulder, up at the clock) ----------
const pointS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-4.9, 0.9, -10.6]], [2.27, [-5.4, 0.95, -10.9]]]), CLOCK, 600, 560);
  const lock = 0.75;
  const face: Face = {
    eyes: 1,
    lx: kf(t, [[0, 0.6], [lock, -0.2]]),
    ly: -1,
    grin: kf(t, [[lock, 0.7], [lock + 0.25, 1]]),
    m: kf(t, [[0, 2.2], [lock - 0.1, 3.5], [lock + 0.05, 3.32]]),
    h: kf(t, [[0, 0.3], [lock, 3.32]]),
  };
  return {
    cam,
    focus: [-7, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        <Dial at={P.ben} t={t} power={kf(t, [[lock, 0], [lock + 0.2, 1]])} />
        <Flash t={t} te={lock} at={[P.ben[0], 0.6, P.ben[2]]} s={1.2} />
        <Blocky look={CAST.ben} pos={P.ben} rotY={faceTo(P.ben, [FX, 0, TZ]) + 0.5} scale={S.ben} pose={t < lock ? {...idle(t), headNod: -0.3} : {...shake(t), headNod: -0.3, armL: [-0.5, 0, -0.6], armR: [-0.5, 0, 0.6]}} expr={t < lock ? 'smug' : 'shock'} />
      </>
    ),
  };
};

// ---------- 5. the clock began to chime, and Ben couldn't move ----------
const CHIMES5 = [0.3, 1.25, 2.2];
const chimeS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-4.1, 2.0, -7.6]], [3.07, [-4.7, 2.0, -8.2]]]), [P.ben[0], 1.6, P.ben[2]], 960, 540);
  const face: Face = {eyes: 1, lx: 0, ly: -1, grin: 1, m: 3.32, h: 3.32};
  const pull = clamp((t - 1.4) / 1.6);
  return {
    cam,
    focus: [-7, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        <Dial at={P.ben} t={t} spin={4} />
        <Pulses at={P.ben} t={t} times={CHIMES5} />
        <Blocky
          look={CAST.ben}
          pos={P.ben}
          rotY={faceTo(P.ben, cam.pos) - 0.2}
          scale={S.ben}
          pose={{
            bob: Math.sin(t * 30) * 0.01,
            lean: -0.08 * pull,
            armL: [-0.9 + Math.sin(t * 9) * 0.6, 0, -0.5],
            armR: [-0.9 - Math.sin(t * 9 + 1) * 0.6, 0, 0.5],
            headTurn: Math.sin(t * 5) * 0.35,
          }}
          expr="scared"
        />
      </>
    ),
  };
};

// ---------- 6. everyone ran, except Leo ----------
const ranS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-4.0, 2.4, -20.6]], [2.23, [-4.3, 2.4, -20.4]]]), [-9.4, 1.6, -13.1], 1000, 560);
  const face: Face = {eyes: 1, lx: 0.3, ly: -1, grin: 1, m: 3.32, h: 3.32};
  const run = (k: string, to: V3, t0: number, seed: number) => {
    const a = clamp((t - t0) / 1.5);
    const p = mix3(P[k], to, a);
    return <Blocky key={k} look={(CAST as any)[k]} pos={p} rotY={faceTo(P[k], to)} scale={S[k]} pose={a > 0 ? runPose(t, 5.5, S[k]) : shake(t, seed)} expr="scared" />;
  };
  return {
    cam,
    focus: [-6, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        <Dial at={P.ben} t={t} spin={4} />
        {kidAt('ben', t, 4, 'scared', {bob: Math.sin(t * 30) * 0.01, armL: [-1.5, 0, -0.4], armR: [-1.5, 0, 0.4]}, undefined, faceTo(P.ben, P.leo))}
        {run('zoe', [4.0, 0, -4.0], 0.05, 1)}
        {run('sam', [4.5, 0, -6.0], 0.2, 2)}
        {run('mia', [3.5, 0, -24.0], 0.0, 3)}
        {run('newkid', [4.0, 0, -22.0], 0.15, 5)}
        {kidAt('leo', t, 6, t < 1.2 ? 'scared' : 'sad', {...shake(t, 6), armL: [-0.3, 0, -0.2], armR: [-0.3, 0, 0.2]}, undefined, faceTo(P.leo, P.ben))}
      </>
    ),
  };
};

// ---------- 7. he jumped in front of Ben, and the hands pointed at him ----------
const L7: V3 = [-12.1, 0, -12.6]; // between Ben and the tower
const B7: V3 = [-9.9, 0, -11.9]; // Ben falls back here
const jumpS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-7.2, 2.4, -3.6]], [3.33, [-7.4, 2.4, -4.0]]]), [-10.6, 1.8, -12.6], 980, 540);
  const run = clamp((t - 0.15) / 0.7);
  const leap = clamp((t - 0.85) / 0.5);
  const g0 = mix3(P.leo, [-10.1, 0, -13.3], run);
  const leoPos: V3 = t < 0.85 ? g0 : [mix(-10.1, L7[0], leap), Math.sin(leap * PI) * 0.9, mix(-13.3, L7[2], leap)];
  const swap = 1.4;
  const fall = clamp((t - 1.3) / 0.45);
  const benPos: V3 = mix3(P.ben, B7, fall);
  const dialAt = mix3(P.ben, L7, clamp((t - swap) / 0.5));
  const face: Face = {eyes: 1, lx: kf(t, [[1.6, 0], [2.0, -0.5]]), ly: -1, grin: 1, m: kf(t, [[1.6, 3.32], [2.05, 3.0]]), h: kf(t, [[1.6, 3.32], [2.1, 3.0]])};
  const landed = t > 1.35;
  if (t >= 1.75) {
    // cut: the clock's hands swing from Ben to Leo
    const u = t - 1.75;
    return {
      cam: aim(kf3(u, [[0, [-3.6, 1.3, -13.0]], [1.6, [-4.2, 1.35, -13.1]]]), CLOCK, 720, 540),
      focus: [-10, 0, -12],
      noMoon: true,
      node: <Tower face={{eyes: 1, lx: kf(u, [[0.05, 0.5], [0.35, -0.4]]), ly: -1, grin: 1, m: kf(u, [[0.05, 3.5], [0.4, 2.85]]), h: kf(u, [[0.05, 3.4], [0.45, 2.95]])}} />,
    };
  }
  return {
    cam,
    focus: [-8, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} />
        <Dial at={dialAt} t={t} spin={4} />
        <Blocky
          look={CAST.leo}
          pos={leoPos}
          rotY={landed ? faceTo(L7, B7) + 0.6 : faceTo(P.leo, L7)}
          scale={S.leo}
          pose={t < 0.85 ? (run > 0 ? runPose(t, 6, S.leo) : shake(t)) : landed ? {...idle(t), armL: [0, 0, -1.3], armR: [0, 0, 1.3]} : {armL: [-2.4, 0, -0.3], armR: [-2.4, 0, 0.3], legL: -0.7, legR: 0.4, lean: 0.2}}
          expr={landed ? 'sad' : 'shock'}
        />
        <Blocky
          look={CAST.ben}
          pos={fall > 0.99 ? [B7[0], -1.62 * S.ben * 0.9, B7[2]] : benPos}
          rotY={faceTo(B7, L7) + 0.3}
          scale={S.ben}
          pose={fall > 0.99 ? {legL: -1.4, legR: -1.3, armL: [-0.6, 0, -0.5], armR: [-1.4, 0, 0.3], lean: -0.15} : t < 1.3 ? {bob: Math.sin(t * 30) * 0.01, armL: [-1.5, 0, -0.4], armR: [-1.5, 0, 0.4]} : {lean: -0.3 * fall, armL: [-1.0, 0, -0.6], armR: [-1.0, 0, 0.6]}}
          expr="shock"
        />
      </>
    ),
  };
};

// ---------- 8. on the twelfth chime, Leo was gone (pulled up into the little door) ----------
const gone = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-4.6, 1.0, -9.3]], [2.83, [-4.9, 1.05, -9.7]]]), [-13.5, 6.8, -12.6], 900, 560);
  const lift = 0.55;
  const inT = 1.25;
  const u = clamp((t - lift) / (inT - lift));
  const path = (k: number): V3 => {
    const a = mix3([L7[0], 0.2, L7[2]], [DOOR[0] - 0.2, DOOR[1] - 0.5, DOOR[2]], k * k);
    return [a[0], a[1] + Math.sin(k * PI) * 1.5, a[2]];
  };
  const leoPos = t < lift ? ([L7[0], Math.sin(t * 6) * 0.05 + t * 0.4, L7[2]] as V3) : path(u);
  const sc = mix(S.leo, 0.08, u ** 1.5);
  const door = kf(t, [[0.3, 0], [0.7, 1], [inT + 0.05, 1], [inT + 0.35, 0]]);
  const face: Face = {eyes: kf(t, [[inT + 0.2, 1], [inT + 0.8, 0.15]]), lx: 0, ly: -0.6, grin: kf(t, [[inT, 1], [inT + 0.8, 0.4]]), m: kf(t, [[0, 3.0], [inT, 0]]), h: kf(t, [[0, 3.0], [inT, 0]])};
  return {
    cam,
    focus: [-9, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} door={door} />
        <Dial at={L7} t={t} power={kf(t, [[lift, 1], [inT, 0]])} spin={6} />
        <Pulses at={L7} t={t} times={[0.15]} />
        <Flash t={t} te={inT} at={[DOOR[0] + 0.6, DOOR[1], DOOR[2]]} s={1.6} />
        {t < inT && (
          <Blocky look={CAST.leo} pos={leoPos} rotY={faceTo(L7, B7) + 0.8} scale={sc} pose={{armL: [-0.3, 0, -0.7], armR: [-0.3, 0, 0.7], legL: 0.15, legR: -0.1}} expr={t < lift ? 'smile' : 'sad'} />
        )}
        <Blocky
          look={CAST.ben}
          pos={[B7[0], -1.62 * S.ben * 0.9, B7[2]]}
          rotY={faceTo(B7, L7) + 0.2}
          scale={S.ben}
          pose={{legL: -1.4, legR: -1.3, armL: [-0.6, 0, -0.5], armR: [-2.2 - Math.min(0.6, t * 0.5), 0, 0.2], lean: -0.1, headNod: -0.35}}
          expr="sad"
        />
      </>
    ),
  };
};

// ---------- 9. now every midnight, a little door opens... and Leo waves at Ben ----------
const doorS = (t: number): Shot => {
  const BENSTAND: V3 = [-9.0, 0, -12.4];
  const c0 = aim([-1.0, 1.2, -12.3], [-12.5, 9.0, -12.5], 960, 540);
  const c1 = aim([-2.2, 8.5, -12.4], DOOR, 1400, 540);
  const k = kf(t, [[0.9, 0], [2.2, 1]]);
  const cam = {pos: mix3(c0.pos, c1.pos, k), look: mix3(c0.look, c1.look, k)};
  const door = kf(t, [[1.0, 0], [1.5, 1]]);
  const out = clamp((t - 1.6) / 0.6);
  const leoP: V3 = [mix(DOOR[0] - 0.1, LEDGE[0] + 0.05, out), LEDGE[1] + 0.07, TZ];
  const end = 4.4;
  const face: Face = {
    eyes: kf(t, [[end, 0], [end + 0.3, 1]]),
    lx: 0,
    ly: kf(t, [[end, -1], [end + 1.0, -0.3]]),
    grin: kf(t, [[end, 0.3], [end + 0.5, 1]]),
    m: kf(t, [[0, 0], [end, 0], [end + 1.0, PI]]),
    h: 0,
  };
  return {
    cam,
    focus: [-8, 0, -12],
    noMoon: true,
    node: (
      <>
        <Tower face={face} door={door} glow={0.8} />
        <Blocky look={CAST.ben} pos={BENSTAND} rotY={faceTo(BENSTAND, [FX, 0, TZ])} scale={S.ben} pose={{...idle(t), headNod: -0.45, armR: t > 2.6 ? [0, 0, 2.4 + Math.sin(t * 5) * 0.3] : [0, 0, 0.1]}} expr="sad" />
        {out > 0 && (
          <Blocky look={leoClock} pos={leoP} rotY={PI / 2 - 0.2} scale={0.24} pose={{...idle(t), armR: t > 2.3 ? [0, 0, 2.5 + Math.sin(t * 6) * 0.4] : [0, 0, 0.2]}} expr="smile" />
        )}
      </>
    ),
  };
};

const RAW: Record<string, (t: number) => Shot> = {hook, hands: handsS, laugh: laughS, point: pointS, chime: chimeS, ran: ranS, jump: jumpS, gone, door: doorS};
export const SCENES: Record<string, (t: number) => Shot> = Object.fromEntries(
  Object.entries(RAW).map(([k, f]) => [k, (t: number) => ({...f(t), hideTable: true}) as Shot]),
);
