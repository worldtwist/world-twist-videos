import React from 'react';
import * as THREE from 'three';
import {Blocky, CAST, CharProps, Expr, Look, Pose} from './Blocky';
import {LUNCH} from './World';
import {add, clamp, easeIn, easeOut, kf, kf3, rng, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night';
  focus: V3;
  node: React.ReactNode;
  dark?: number;
  black?: number;
  white?: number; // 0..1 flash over the picture
  whiteColor?: string;
  noMoon?: boolean;
  hideTable?: boolean;
}

// 2026-12-15 "your reflection wants out": a bedroom set (far away from town, at x=300) with a glowing standing mirror that is
// a real opening into a blue "mirror world". Leo's reflection pulls him in and walks out as the wrong Leo (the name on
// his hoodie is backwards); only Zoe notices, and she trades places to get the real Leo out.
const PI = Math.PI;
const R: V3 = [300, 0, 0];
const S = 0.62; // kid size (about 3.6 units tall)
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({walk: (t * speed * 2.3) / Math.max(0.5, scale), walkAmp: amp});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const shake = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 24 + seed) * 0.015, headTilt: Math.sin(t * 19 + seed) * 0.03});
const laugh = (t: number, seed = 0): Pose => ({bob: Math.abs(Math.sin(t * 14 + seed)) * 0.12, headNod: -0.18 + Math.sin(t * 14 + seed) * 0.05, armL: [-0.5, 0, -0.3], armR: [-0.5, 0, 0.3]});
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const ex = (t: number, keys: [number, Expr][]): Expr => {
  let e = keys[0][1];
  for (const [k, v] of keys) if (t >= k) e = v;
  return e;
};

/** camera at pos, looking so that `target` shows at screen pixel (px, py) of 1080x1920 */
const aim = (pos: V3, target: V3, py: number, px = 540, fov = 50) => {
  const F = 960 / Math.tan((fov / 2) * (PI / 180));
  const d = [target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]];
  const yaw = Math.atan2(d[0], d[2]) + Math.atan((px - 540) / F);
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) - Math.atan((960 - py) / F);
  const look: V3 = [pos[0] + Math.sin(yaw) * Math.cos(pitch) * 10, pos[1] + Math.sin(pitch) * 10 - 0.4, pos[2] + Math.cos(yaw) * Math.cos(pitch) * 10];
  return {pos, look, fov};
};
type Cam = {pos: V3; look: V3; fov: number};
const camMix = (a: Cam, b: Cam, k: number): Cam => ({pos: mix3(a.pos, b.pos, k), look: mix3(a.look, b.look, k), fov: mix(a.fov, b.fov, k)});

// ---------------------------------------------------------------- the cast of this story
const LEO: Look = {...CAST.leo, key: 'leoN', print: 'LEO'};
const PALE = {skin: '#a9b9c6'};
const LEO_GLOW: Look = {...LEO, key: 'leoG', skin: '#2c7fc0', c1: '#1d4da3', glowEyes: '#7df3ff', blush: false}; // inside the glass
const WRONG: Look = {...LEO, key: 'leoW', blush: false}; // looks just like Leo, but mirrored
const WRONG_NIGHT: Look = {...WRONG, key: 'leoY', skin: '#2f86d0', c1: '#1b4796', glowEyes: '#7df3ff'};
const LEO_IN: Look = {...LEO, key: 'leoI', skin: '#c79f86', blush: false};
const ZOE = CAST.zoe;
const ZOE_IN: Look = {...CAST.zoe, key: 'zoeI', ...PALE, c1: '#2f8f7a', c2: '#1d5f63', hairColor: '#5a45a8'};

/** a character flipped left-right (its name reads backwards) */
const Flip: React.FC<CharProps> = ({pos, rotY = 0, ...p}) => (
  <group position={pos} rotation-y={rotY} scale={[-1, 1, 1]}>
    <Blocky {...p} pos={[0, 0, 0]} />
  </group>
);
/** exact mirror image of a character standing at pos (z > 0) in front of the mirror plane z = 0 */
const Refl: React.FC<CharProps> = (p) => (
  <group scale={[1, 1, -1]}>
    <Blocky {...p} />
  </group>
);

// ---------------------------------------------------------------- textures
const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, rep?: [number, number]) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (rep) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep[0], rep[1]);
  }
  return t;
};
const softTex = (rgb: string, size = 128) =>
  canvasTex(size, size, (g) => {
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, `rgba(${rgb},1)`);
    gr.addColorStop(0.35, `rgba(${rgb},0.45)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
  });
const wallTex = canvasTex(
  128,
  128,
  (g) => {
    g.fillStyle = '#5a5fa6';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#656ab3';
    g.fillRect(0, 0, 64, 128);
    g.fillStyle = 'rgba(255,240,180,0.55)';
    [[32, 32], [96, 96]].forEach(([x, y]) => {
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * PI) / 4;
        const r = i % 2 ? 3 : 9;
        g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      g.fill();
    });
  },
  [1, 1],
);
wallTex.repeat.set(0.6, 0.6);
const floorTex = canvasTex(
  256,
  256,
  (g) => {
    const r = rng(4);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = ['#8a5a3a', '#7d5034', '#94623f', '#845637'][i];
      g.fillRect(i * 64, 0, 64, 256);
      for (let k = 0; k < 12; k++) {
        g.fillStyle = 'rgba(40,20,8,0.12)';
        g.fillRect(i * 64 + r() * 60, r() * 200, 2, 30 + r() * 60);
      }
      g.fillStyle = 'rgba(30,14,6,0.6)';
      g.fillRect(i * 64, 0, 3, 256);
      g.fillRect(i * 64, (i * 97) % 256, 64, 3);
    }
  },
  [5, 5],
);
const deepTex = canvasTex(512, 512, (g) => {
  g.fillStyle = '#06182f';
  g.fillRect(0, 0, 512, 512);
  const gr = g.createRadialGradient(256, 250, 10, 256, 250, 300);
  gr.addColorStop(0, '#5fe0f5');
  gr.addColorStop(0.28, '#2a9cc4');
  gr.addColorStop(0.62, '#12507f');
  gr.addColorStop(1, 'rgba(6,24,47,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
});
const glassTex = canvasTex(256, 384, (g) => {
  g.clearRect(0, 0, 256, 384);
  g.filter = 'blur(6px)';
  g.fillStyle = 'rgba(210,250,255,0.5)';
  [[30, 34], [92, 12], [190, 22]].forEach(([x, w]) => {
    g.beginPath();
    g.moveTo(x + 90, 0);
    g.lineTo(x + 90 + w, 0);
    g.lineTo(x - 60 + w, 384);
    g.lineTo(x - 60, 384);
    g.fill();
  });
});
const frostTex = canvasTex(256, 384, (g) => {
  const r = rng(12);
  const gr = g.createRadialGradient(128, 180, 40, 128, 192, 230);
  gr.addColorStop(0, 'rgba(190,235,250,0.62)');
  gr.addColorStop(0.5, 'rgba(205,242,252,0.85)');
  gr.addColorStop(1, 'rgba(235,252,255,1)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 384);
  for (let i = 0; i < 260; i++) {
    const x = r() * 256;
    const y = r() * 384;
    g.strokeStyle = `rgba(255,255,255,${0.15 + r() * 0.35})`;
    g.lineWidth = 1 + r() * 1.5;
    const a = r() * PI;
    const l = 6 + r() * 18;
    g.beginPath();
    g.moveTo(x - Math.cos(a) * l, y - Math.sin(a) * l);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
});
const outTex = canvasTex(1024, 768, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 768);
  gr.addColorStop(0, '#0a1236');
  gr.addColorStop(0.6, '#25397c');
  gr.addColorStop(1, '#3f5aa6');
  g.fillStyle = gr;
  g.fillRect(0, 0, 1024, 768);
  const r = rng(9);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.6})`;
    g.fillRect(r() * 1024, r() * 420, 2.5, 2.5);
  }
  const m = g.createRadialGradient(512, 330, 120, 512, 330, 340);
  m.addColorStop(0, 'rgba(200,220,255,0.75)');
  m.addColorStop(1, 'rgba(120,150,230,0)');
  g.fillStyle = m;
  g.fillRect(0, 0, 1024, 768);
  g.fillStyle = '#eef3ff';
  g.beginPath();
  g.arc(512, 330, 150, 0, PI * 2);
  g.fill();
  g.fillStyle = 'rgba(190,200,225,0.6)';
  [[450, 280, 26], [570, 390, 34], [560, 250, 18], [440, 400, 16]].forEach(([x, y, q]) => {
    g.beginPath();
    g.arc(x, y, q, 0, PI * 2);
    g.fill();
  });
  g.fillStyle = '#0b1230';
  for (let x = -40; x < 1080; x += 90) {
    const h = 90 + r() * 110;
    g.beginPath();
    g.moveTo(x - 70, 768);
    g.lineTo(x + 20, 768 - h - 60);
    g.lineTo(x + 110, 768);
    g.fill();
  }
});

// ---------------------------------------------------------------- materials / geometry
const GB = new THREE.BoxGeometry(1, 1, 1);
const GP = new THREE.PlaneGeometry(1, 1);
const GRing = new THREE.RingGeometry(0.86, 1, 48);
const std = (color: string, o: object = {}) => new THREE.MeshStandardMaterial({color, roughness: 0.75, ...o});
const basic = (o: object) => new THREE.MeshBasicMaterial({fog: false, ...o} as any);
const M = {
  wall: new THREE.MeshStandardMaterial({map: wallTex, roughness: 0.95}),
  floor: new THREE.MeshStandardMaterial({map: floorTex, roughness: 0.6}),
  skirting: std('#e8e4f2'),
  frame: new THREE.MeshPhysicalMaterial({color: '#d9a441', roughness: 0.35, metalness: 0.35, clearcoat: 0.6}),
  rim: basic({color: '#9ff4ff'}),
  deep: basic({map: deepTex}),
  side: basic({color: '#0c3a5e', side: THREE.DoubleSide}),
  inFloor: basic({color: '#14557d'}),
  dark: basic({color: '#071a30'}),
  wood: std('#8a5232'),
  bedsheet: std('#dfe6ff'),
  blanket: std('#d8405a'),
  shade: std('#ffdf9a', {emissive: '#ffb84d', emissiveIntensity: 1.5}),
  shadeOff: std('#57504a'),
  out: basic({map: outTex, color: '#aab6dd'}),
  white: std('#f2f0fa'),
  rug: std('#3d8f8a'),
  rug2: std('#f3e6c4'),
  poster: std('#ffcf4d'),
  posterIn: std('#e2556f'),
};
const add_ = THREE.AdditiveBlending;
const glowWarm = new THREE.SpriteMaterial({map: softTex('255,196,110'), blending: add_, depthWrite: false, transparent: true, fog: false, opacity: 0.7});
const mistTex = softTex('150,232,250');

const Box: React.FC<{m: THREE.Material; p: V3; s: V3; r?: V3; sh?: boolean}> = ({m, p, s, r, sh}) => (
  <mesh geometry={GB} material={m} position={p} scale={s} rotation={r} castShadow={!!sh} receiveShadow />
);

// mirror opening
const OX = 1.9;
const OY0 = 0.25;
const OY1 = 6.0;

/** a wall with an opening, facing +z, its front face at z = 0 */
const WallWithHole: React.FC<{x: number; y0: number; y1: number}> = ({x, y0, y1}) => {
  const W = 9;
  const H = 11;
  const piece = (cx: number, cy: number, w: number, h: number, k: string) => <Box key={k} m={M.wall} p={[cx, cy, -0.15]} s={[w, h, 0.3]} />;
  return (
    <>
      {piece(-(W + x) / 2, H / 2, W - x, H, 'l')}
      {piece((W + x) / 2, H / 2, W - x, H, 'r')}
      {piece(0, (H + y1) / 2, 2 * x, H - y1, 't')}
      {y0 > 0 && piece(0, y0 / 2, 2 * x, y0, 'b')}
      <Box m={M.skirting} p={[-(W + x) / 2 - 0.2, 0.25, 0.05]} s={[W - x - 0.4, 0.5, 0.14]} />
      <Box m={M.skirting} p={[(W + x) / 2 + 0.2, 0.25, 0.05]} s={[W - x - 0.4, 0.5, 0.14]} />
    </>
  );
};

const LampStand: React.FC<{p: V3; on?: number}> = ({p, on = 1}) => (
  <group position={p}>
    <Box m={M.wood} p={[0, 0.9, 0]} s={[1.5, 1.8, 1.3]} sh />
    <Box m={M.frame} p={[0, 1.3, 0.67]} s={[0.4, 0.12, 0.08]} />
    <Box m={M.white} p={[0, 2.05, 0]} s={[0.35, 0.5, 0.35]} />
    <Box m={on > 0.5 ? M.shade : M.shadeOff} p={[0, 2.75, 0]} s={[1.0, 0.95, 1.0]} />
    {on > 0.5 && <sprite material={glowWarm} position={[0, 2.75, 0.6]} scale={[4.6, 4.6, 1]} />}
    <pointLight position={[0.4, 3.1, 1.6]} color="#ffbe70" intensity={34 * on} distance={16} decay={2} />
  </group>
);

const Bed: React.FC<{p: V3; rotY?: number}> = ({p, rotY = 0}) => (
  <group position={p} rotation-y={rotY}>
    <Box m={M.wood} p={[0, 0.6, 0]} s={[3.6, 0.7, 6]} sh />
    <Box m={M.wood} p={[0, 1.7, -3]} s={[3.8, 3.0, 0.35]} sh />
    <Box m={M.bedsheet} p={[0, 1.15, 0]} s={[3.4, 0.6, 5.7]} sh />
    <Box m={M.blanket} p={[0, 1.3, 0.9]} s={[3.6, 0.55, 4.0]} sh />
    <Box m={M.white} p={[0, 1.65, -2.1]} s={[2.4, 0.5, 1.2]} sh />
  </group>
);

const Floor: React.FC = () => (
  <>
    <mesh geometry={GP} material={M.floor} rotation-x={-PI / 2} position={[0, 0.04, 8]} scale={[26, 17, 1]} receiveShadow />
    <mesh geometry={GP} material={M.rug2} rotation-x={-PI / 2} position={[0, 0.055, 3.6]} scale={[5.4, 4.6, 1]} receiveShadow />
    <mesh geometry={GP} material={M.rug} rotation-x={-PI / 2} position={[0, 0.07, 3.6]} scale={[4.9, 4.1, 1]} receiveShadow />
  </>
);

// per-render animated materials (created once, values set every frame)
const glassM = basic({map: glassTex, transparent: true, blending: add_, depthWrite: false, opacity: 0.35});
const frostM = basic({map: frostTex, transparent: true, depthWrite: false, opacity: 0});
const mistMats = Array.from({length: 7}, () => new THREE.SpriteMaterial({map: mistTex, transparent: true, depthWrite: false, fog: false, opacity: 0.3}));
const ringMats = Array.from({length: 4}, () => basic({color: '#c9fbff', transparent: true, depthWrite: false, blending: add_, side: THREE.DoubleSide}));
const rimM = basic({color: '#9ff4ff'});
const haloM = new THREE.SpriteMaterial({map: softTex('90,220,255'), blending: add_, depthWrite: false, transparent: true, fog: false, opacity: 0.5});

interface MirrorP {
  t: number;
  glow?: number; // 0..1.5 brightness of the rim and the light it throws
  frost?: number; // 0..1 the glass freezes over
  ripples?: {t: number; x: number; y: number}[];
  lamp?: boolean;
  far?: boolean; // also draw the wall with the window behind the camera side
}
const Mirror: React.FC<MirrorP> = ({t, glow = 1, frost = 0, ripples = [], lamp = true, far}) => {
  const fl = glow * (1 + 0.06 * Math.sin(t * 17) + 0.04 * Math.sin(t * 29));
  rimM.color.setRGB(0.22 * fl, 0.72 * fl, 0.85 * fl);
  haloM.opacity = 0.42 * Math.min(1.4, fl);
  frostM.opacity = frost;
  glassM.opacity = 0.3;
  const w = OX;
  const cy = (OY0 + OY1) / 2;
  const h = OY1 - OY0;
  return (
    <>
      <Floor />
      <WallWithHole x={w} y0={OY0} y1={OY1} />
      {/* mirror world: a deep blue room behind the glass */}
      <mesh geometry={GP} material={M.deep} position={[0, 3.3, -6]} scale={[15, 13, 1]} />
      <mesh geometry={GP} material={M.side} position={[-6, 3, -3.2]} rotation-y={PI / 2} scale={[6, 14, 1]} />
      <mesh geometry={GP} material={M.side} position={[6, 3, -3.2]} rotation-y={PI / 2} scale={[6, 14, 1]} />
      <mesh geometry={GP} material={M.inFloor} rotation-x={-PI / 2} position={[0, 0.06, -3.2]} scale={[12, 5.8, 1]} />
      {/* dark back of the wall, seen from inside the mirror */}
      <Box m={M.dark} p={[-(8 + w) / 2, 4, -0.34]} s={[8 - w, 10, 0.06]} />
      <Box m={M.dark} p={[(8 + w) / 2, 4, -0.34]} s={[8 - w, 10, 0.06]} />
      <Box m={M.dark} p={[0, OY1 + 2, -0.34]} s={[2 * w, 4, 0.06]} />
      {mistMats.map((m, i) => {
        m.opacity = 0.2 + 0.08 * Math.sin(t * 1.3 + i * 2);
        return <sprite key={i} material={m} position={[Math.sin(i * 2.4 + t * 0.35) * 2.6, 0.8 + (i % 4) * 1.5, -3.2 - (i % 3) * 0.9]} scale={[4.2, 2.6, 1]} />;
      })}
      {/* frame: gold with a glowing inner rim */}
      {[
        [-w - 0.22, cy, 0.46, h + 0.9],
        [w + 0.22, cy, 0.46, h + 0.9],
        [0, OY1 + 0.22, 2 * w + 0.9, 0.46],
        [0, OY0 - 0.12, 2 * w + 0.9, 0.3],
      ].map(([x, y, sx, sy], i) => (
        <Box key={i} m={M.frame} p={[x, y, 0.1]} s={[sx, sy, 0.5]} sh />
      ))}
      {[
        [-w + 0.04, cy, 0.1, h],
        [w - 0.04, cy, 0.1, h],
        [0, OY1 - 0.04, 2 * w, 0.1],
        [0, OY0 + 0.06, 2 * w, 0.1],
      ].map(([x, y, sx, sy], i) => (
        <Box key={i} m={rimM} p={[x, y, 0.12]} s={[sx, sy, 0.5]} />
      ))}
      <Box m={M.frame} p={[0, OY1 + 0.62, 0.1]} s={[1.1, 0.5, 0.4]} r={[0, 0, PI / 4]} />
      <sprite material={haloM} position={[0, cy, -5.6]} scale={[13, 14, 1]} />
      {/* the glass */}
      <mesh geometry={GP} material={glassM} position={[0, cy, 0.02]} scale={[2 * w, h, 1]} />
      {frost > 0.01 && <mesh geometry={GP} material={frostM} position={[0, cy, 0.04]} scale={[2 * w, h, 1]} renderOrder={5} />}
      {ripples.flatMap((rp, j) =>
        [0, 0.16].map((d, i) => {
          const dt = t - rp.t - d;
          const m = ringMats[(j * 2 + i) % 4];
          if (dt < 0 || dt > 0.9) return null;
          m.opacity = 0.9 * (1 - dt / 0.9);
          const s = 0.15 + 1.9 * easeOut(dt / 0.9);
          return <mesh key={`${j}_${i}`} geometry={GRing} material={m} position={[rp.x, rp.y, 0.06]} scale={[s, s, 1]} renderOrder={6} />;
        }),
      )}
      <pointLight position={[0, 3.4, 1.0]} color="#7fe6ff" intensity={13 * fl} distance={13} decay={2} />
      <pointLight position={[0, 5.4, -2.6]} color="#59c8ff" intensity={14 * fl} distance={9} decay={2} />
      {lamp && <LampStand p={[-3.55, 0, 1.0]} />}
      {/* poster + bed at the sides */}
      <Box m={M.poster} p={[3.7, 5.0, 0.05]} s={[1.7, 2.2, 0.08]} />
      <Box m={M.posterIn} p={[3.7, 5.0, 0.1]} s={[1.3, 1.8, 0.06]} />
      <Bed p={[5.6, 0, 4.2]} />
      {far && (
        <group position={[0, 0, 11]} rotation-y={PI}>
          <WindowWall />
          <LampStand p={[3.4, 0, 1.0]} />
        </group>
      )}
    </>
  );
};

// window
const WX = 2.0;
const WY0 = 2.5;
const WY1 = 7.0;
const WindowWall: React.FC = () => (
  <>
    <WallWithHole x={WX} y0={WY0} y1={WY1} />
    <mesh geometry={GP} material={M.out} position={[0, 5.2, -9]} scale={[22, 16.5, 1]} />
    {[-WX - 0.15, WX + 0.15].map((x) => (
      <Box key={x} m={M.white} p={[x, (WY0 + WY1) / 2, 0.06]} s={[0.36, WY1 - WY0 + 0.6, 0.4]} sh />
    ))}
    {[WY0 - 0.12, WY1 + 0.15].map((y) => (
      <Box key={y} m={M.white} p={[0, y, 0.1]} s={[2 * WX + 0.8, 0.36, 0.55]} sh />
    ))}
    {/* curtains */}
    {[-1, 1].map((s) => (
      <group key={s}>
        {[0, 1, 2].map((k) => (
          <Box key={k} m={M.blanket} p={[s * (WX + 0.35 + k * 0.42), 4.6, 0.36 + (k % 2) * 0.12]} s={[0.4, 5.6, 0.22]} sh />
        ))}
      </group>
    ))}
    <mesh geometry={GP} material={glassM} position={[0, (WY0 + WY1) / 2, 0.0]} scale={[2 * WX, WY1 - WY0, 1]} />
  </>
);

/** put a bedroom shot (local coordinates) far away from the town */
const room = (cam: Cam, node: React.ReactNode, o: Partial<Shot> = {}): Shot => ({
  cam: {pos: add(cam.pos, R), look: add(cam.look, R), fov: cam.fov},
  focus: add(R, [0, 0, 3]),
  noMoon: true,
  node: (
    <group position={R}>
      {node}
      {/* soft fill from the camera side so faces stay readable */}
      <pointLight position={[1.2, 5.2, cam.pos[2] < 0 ? -3.2 : 8.6]} color="#ffe3c4" intensity={cam.pos[2] < 0 ? 0 : 42} distance={18} decay={2} />
    </group>
  ),
  ...o,
});

// ---------------------------------------------------------------- 1. hook: "your reflection wants out"
const hook = (t: number): Shot => {
  const out = kf(t, [[1.4, 0], [1.8, 1]], easeOut);
  const bang = (t0: number) => Math.max(0, 1 - Math.abs(t - t0) / 0.14);
  const b = bang(0.14) + bang(0.55) + bang(0.95);
  const up = -2.45 + 0.4 * b;
  const cam = camMix(aim([0.7, 6.4, 12.6], [0, 4.7, 0], 700), aim([0.1, 6.2, 11.2], [0, 4.7, 0], 700), clamp(t / 2.9));
  return room(
    cam,
    <>
      <Mirror t={t} glow={1 + 0.35 * b + 0.3 * out} ripples={[{t: 0.14, x: -1.2, y: 5.2}, {t: 0.55, x: 1.2, y: 5.2}, {t: 1.45, x: 0, y: 4.2}]} />
      <Flip
        look={LEO_GLOW}
        pos={[0, 0.2, mix(-1.35, 0.15, out)]}
        scale={0.94}
        pose={{
          lean: 0.06 + 0.2 * out,
          headTilt: kf(t, [[0, 0.1], [1.0, -0.16], [1.4, -0.16], [1.9, 0.16]]),
          headNod: 0.1 + 0.12 * out,
          armL: [mix(up, -1.0 + 0.08 * Math.sin(t * 9), out), 0, mix(0.02, 0.25, out)],
          armR: [mix(up, -1.1 + 0.08 * Math.sin(t * 8 + 1), out), 0, mix(-0.02, -0.25, out)],
        }}
        expr="creepy"
      />
      <Blocky look={LEO} pos={[0.05, 0, 3.7]} scale={0.54} pose={{...shake(t), armL: [-0.25, 0, -0.35], armR: [-0.25, 0, 0.35], headTurn: 0.18 * Math.sin(t * 3)}} expr="scared" />
    </>,
  );
};

// ---------------------------------------------------------------- 2. Leo stops waving, the reflection doesn't
const wave = (t: number): Shot => {
  const x = -1.05;
  const drop = kf(t, [[0.6, 0], [0.95, 1]]);
  const w = (q: number) => 0.2 + 0.4 * Math.sin(q * 9.5);
  const look = kf(t, [[1.35, 0], [1.75, 1]]);
  const real: Pose = {...idle(t), armR: [mix(-2.7, -0.05, drop), 0, mix(w(t), 0, drop)], headTilt: kf(t, [[1.3, 0], [1.6, 0.16]])};
  const fake: Pose = {bob: 0, armR: [-2.7, 0, w(t < 1.5 ? t : 1.5 + (t - 1.5) * 0.7)], headTilt: 0.22 * look, headTurn: -0.42 * look};
  const cam = camMix(aim([3.0, 4.3, 8.4], [x, 2.95, -1.7], 720, 720, 54), aim([2.5, 3.6, 4.6], [x, 2.95, -1.7], 700, 540, 40), kf(t, [[0.95, 0], [2.4, 1]]));
  return room(
    cam,
    <>
      <Mirror t={t} glow={1 + 0.4 * clamp((t - 1.85) / 0.1)} />
      <Blocky look={LEO} pos={[x, 0, 1.7]} rotY={PI} scale={S} pose={real} expr="smile" />
      <Refl look={t > 1.85 ? LEO_GLOW : LEO_IN} pos={[x, 0, 1.7]} rotY={PI} scale={S} pose={fake} expr={ex(t, [[0, 'smile'], [1.35, 'creepy']])} />
    </>,
  );
};

// ---------------------------------------------------------------- 3. it pulls him in
const sideCam = (t: number, d = 0): Cam => aim([6.2 - d, 3.7, 6.7 - d], [0, 2.9, 0.4], 790, 610, 47);
const grab = (t: number): Shot => {
  const reach = kf(t, [[0, 0.2], [0.3, 1]], easeOut);
  const pull = kf(t, [[1.15, 0], [1.75, 1]], easeIn);
  const z = mix(1.75, -1.1, pull);
  const gone = t > 1.85;
  return room(
    camMix(sideCam(t), sideCam(t, 1.0), clamp(t / 2.4)),
    <>
      <Mirror t={t} glow={1 + 0.5 * reach + 0.6 * pull} ripples={[{t: 0.12, x: 0.9, y: 2.7}, {t: 1.5, x: 0, y: 2.6}]} />
      {!gone && (
        <Blocky
          look={pull > 0.7 ? LEO_IN : LEO}
          pos={[0, 0, z]}
          rotY={PI}
          scale={S}
          pose={{...shake(t), armL: [-1.5, 0, 0], armR: [-0.4 - 1.4 * pull, 0, 0.5], lean: 0.05 + 0.38 * pull - 0.22 * kf(t, [[0.6, 0], [0.9, 1], [1.2, 0]]), headTurn: -0.95 + 0.4 * pull, legL: -0.4 * pull, legR: 0.5 * pull}}
          expr={t < 0.25 ? 'shock' : 'scared'}
        />
      )}
      <Refl
        look={LEO_GLOW}
        pos={[mix(0, -0.4, pull), 0, mix(1.35, 3.1, pull)]}
        rotY={PI}
        scale={S}
        pose={{lean: 0.28 * reach, armL: [-1.5 * reach - 0.1, 0, 0], headTurn: -0.35, headTilt: 0.12}}
        expr="creepy"
      />
    </>,
    {white: kf(t, [[1.72, 0], [1.86, 0.85], [2.15, 0]])},
  );
};

// ---------------------------------------------------------------- 4. the wrong Leo walks out
const swap = (t: number): Shot => {
  const z = kf(t, [[0.0, -0.7], [1.45, 2.5]], (x) => x);
  const walking = t < 1.45;
  const bang = Math.max(0, Math.sin(t * 11));
  const cam = camMix(aim([1.2, 5.1, 10.6], [0.2, 3.0, 0], 800, 540, 46), aim([0.8, 4.6, 9.6], [0.1, 3.0, 0], 790, 540, 44), clamp(t / 2));
  return room(
    cam,
    <>
      <Mirror t={t} glow={1.1} ripples={[{t: 0.25, x: -0.5, y: 2.5}, {t: 1.0, x: 1.0, y: 3.2}]} />
      <Blocky look={LEO_IN} pos={[1.0, 0.75, -0.85]} scale={S} pose={{...shake(t), armL: [-2.2 + 0.35 * bang, 0, 0.1], armR: [-2.2 + 0.35 * (1 - bang), 0, -0.1]}} expr="scared" />
      <Flip
        look={t < 0.4 ? LEO_GLOW : WRONG}
        pos={[mix(-0.6, -0.3, clamp(t / 1.4)), 0, z]}
        rotY={0.12}
        scale={S}
        pose={{...(walking ? walkPose(t, 2.4, S, 0.8) : idle(t)), headTilt: kf(t, [[1.4, 0], [1.75, 0.22]])}}
        expr="creepy"
      />
    </>,
  );
};

// ---------------------------------------------------------------- 5. nobody noticed, except Zoe
const nobody = (t: number): Shot => {
  const O = LUNCH;
  const k = kf(t, [[0.95, 0], [1.4, 1]]);
  const wide = aim(add(O, [0.2, 5.2, 17.2]), add(O, [0, 3.2, 3]), 800, 540, 46);
  const close = aim(add(O, [1.0, 3.5, 12.6]), add(O, [1.75, 3.0, 8.4]), 760, 560, 46);
  return {
    cam: camMix(wide, close, k),
    sky: 'dusk',
    focus: add(O, [0, 0, 5]),
    node: (
      <>
        <Flip look={WRONG} pos={add(O, [-0.5, 0, 2.4])} scale={0.78} pose={laugh(t)} expr="grin" />
        <Blocky look={CAST.mia} pos={add(O, [-2.7, 0, 3.2])} rotY={0.65} scale={0.72} pose={laugh(t, 1)} expr="laugh" />
        <Blocky look={CAST.ben} pos={add(O, [1.7, 0, 2.2])} rotY={-0.5} scale={0.74} pose={laugh(t, 2)} expr="laugh" />
        <Blocky
          look={ZOE}
          pos={add(O, [1.75, 0, 8.4])}
          rotY={kf(t, [[0.9, PI - 0.5], [1.3, 0.25]])}
          scale={S}
          pose={{...idle(t), headTurn: kf(t, [[1.3, 0], [1.6, -0.3]])}}
          expr={ex(t, [[0, 'smile'], [0.9, 'sus'], [1.5, 'scared']])}
        />
      </>
    ),
  };
};

// ---------------------------------------------------------------- 6. his name was backwards
const back = (t: number): Shot => {
  const O = LUNCH;
  const turn = kf(t, [[0.95, 0], [1.2, 1]]);
  const a = aim(add(O, [0.5, 3.5, 10.2]), add(O, [-0.5, 2.4, 2.4]), 900, 540, 40);
  const b = aim(add(O, [0.1, 3.6, 8.9]), add(O, [-0.5, 2.4, 2.4]), 930, 540, 40);
  return {
    cam: camMix(a, b, kf(t, [[0, 0], [1.8, 1]])),
    sky: 'dusk',
    hideTable: true,
    focus: add(O, [0, 0, 5]),
    node: (
      <>
        <Flip
          look={WRONG}
          pos={add(O, [-0.5, 0, 2.4])}
          scale={0.78}
          rotY={0.1}
          pose={{...(t < 0.9 ? {...idle(t), headNod: -0.1} : {}), headTurn: mix(0.75, -0.05, turn), headTilt: 0.2 * turn}}
          expr={t < 0.95 ? 'grin' : 'creepy'}
        />
        <Blocky look={CAST.mia} pos={add(O, [-2.5, 0, 1.4])} rotY={0.75} scale={0.72} pose={laugh(t, 1)} expr="laugh" />
        <Blocky look={CAST.ben} pos={add(O, [1.7, 0, 1.3])} rotY={-0.6} scale={0.74} pose={laugh(t, 2)} expr="laugh" />
      </>
    ),
    dark: 0.35 * turn,
  };
};

// ---------------------------------------------------------------- 7. she runs to the mirror, Leo is fading
const LX = 0.55;
const run = (t: number): Shot => {
  const z = kf(t, [[0, 6.4], [0.95, 1.75]], (x) => x);
  const running = t < 0.95;
  const bang = Math.max(0, Math.sin(t * 10)) * clamp((2.0 - t) / 0.6);
  const frost = kf(t, [[1.2, 0.06], [2.7, 0.62]]);
  const cam = camMix(
    aim([2.1, 4.6, 11.2], [0, 3.1, 0], 780, 540, 46),
    aim([1.5, 3.8, 5.4], [LX, 3.0, -0.9], 700, 580, 40),
    kf(t, [[0.1, 0], [1.5, 1]]),
  );
  return room(
    cam,
    <>
      <Mirror t={t} glow={1.1 - 0.35 * clamp((t - 1.2) / 1.4)} frost={frost} ripples={[{t: 0.5, x: LX + 0.5, y: 3.4}]} />
      <Blocky
        look={LEO_IN}
        pos={[LX, 0.15, -0.9]}
        scale={S}
        pose={{...shake(t), armL: [-2.1 + 0.35 * bang, 0, 0.1], armR: [-2.1 + 0.3 * (1 - bang), 0, -0.1], headNod: kf(t, [[1.9, 0], [2.6, 0.12]])}}
        expr={ex(t, [[0, 'scared'], [1.9, 'sad']])}
      />
      <Blocky
        look={ZOE}
        pos={[-1.05, 0, z]}
        rotY={PI - 0.25}
        scale={S}
        pose={running ? {...walkPose(t, 5.2, S, 1.25), lean: 0.16} : {...shake(t), armR: [-0.9, 0, 0.2], armL: [-0.9, 0, -0.2]}}
        expr="scared"
      />
    </>,
  );
};

// ---------------------------------------------------------------- 8. the rule: one out, one in (seen from inside the mirror)
const rule = (t: number): Shot => {
  const hand = kf(t, [[0.15, 0], [0.6, 1]]);
  const inn = kf(t, [[1.5, 0], [2.1, 1]]);
  const cam = camMix(aim([1.0, 3.6, -5.7], [-0.1, 2.95, 1.7], 700, 500, 46), aim([0.8, 3.5, -4.9], [-0.1, 2.95, 1.6], 690, 500, 44), clamp(t / 2.6));
  return room(
    cam,
    <>
      <Mirror t={t} glow={0.9 + 0.5 * inn} far lamp={false} ripples={[{t: 0.55, x: 0.75, y: 2.5}, {t: 1.6, x: 0.75, y: 2.5}]} />
      <Blocky look={ZOE} pos={[-0.15, 0, mix(1.65, 1.4, inn)]} rotY={PI} scale={S} pose={{...idle(t), armL: [-1.45 * hand, 0, 0.0], headTurn: kf(t, [[1.2, 0.12], [1.6, -0.3], [2.1, 0.12]]), headNod: kf(t, [[1.2, 0], [1.6, 0.22], [2.1, 0]])}} expr={ex(t, [[0, 'scared'], [0.95, 'sad']])} />
      <Blocky look={LEO_IN} pos={[-1.3, -0.1, -1.0]} rotY={0.3} scale={S} pose={{...idle(t, 1), headNod: 0.1, headTurn: 0.12 * Math.sin(clamp((t - 1.3) / 1.2) * PI * 5)}} expr="sad" />
      <pointLight position={[0.4, 4.2, -0.4]} color="#bfeeff" intensity={2.5} distance={8} decay={2} />
    </>,
  );
};

// ---------------------------------------------------------------- 9. Zoe trades places
const trade = (t: number): Shot => {
  const T = 1.78; // the swap
  const reach = kf(t, [[0.2, 0.2], [0.85, 1]]);
  const after = t > T;
  const q = t - T;
  const cam = camMix(sideCam(t, 0.2), sideCam(t, 1.2), clamp(t / 3.2));
  return room(
    cam,
    <>
      <Mirror
        t={t}
        glow={after ? 1.0 : 1 + 0.7 * kf(t, [[1.0, 0], [T, 1]])}
        frost={after ? kf(q, [[0.7, 0], [1.6, 0.25]]) : 0}
        ripples={[{t: 0.75, x: 0.8, y: 2.6}, {t: T, x: 0, y: 2.8}]}
      />
      {!after ? (
        <>
          <Blocky look={ZOE} pos={[0, 0, 1.75 - 0.2 * reach]} rotY={PI} scale={S} pose={{...idle(t), lean: 0.1 * reach, armL: [-1.5 * reach, 0, 0], headTurn: -0.75}} expr={ex(t, [[0, 'sad'], [1.1, 'smile']])} />
          <Blocky look={LEO_IN} pos={[0, 0.1, -1.15 + 0.15 * reach]} rotY={0} scale={S} pose={{...shake(t), lean: 0.1 * reach, armR: [-1.5 * reach, 0, 0], headTurn: 0.6}} expr="scared" />
        </>
      ) : (
        <>
          <Blocky
            look={LEO}
            pos={[0.35, 0, kf(q, [[0, 0.7], [0.35, 2.0]], easeOut)]}
            rotY={PI}
            scale={S}
            pose={{...shake(t), lean: kf(q, [[0, -0.5], [0.4, -0.1]]), armL: [kf(q, [[0.5, -0.3], [0.95, -1.5]]), 0, 0], headTurn: kf(q, [[0.3, -1.0], [0.8, -0.55]])}}
            expr={ex(q, [[0, 'shock'], [0.75, 'sad']])}
          />
          <Blocky look={ZOE_IN} pos={[0, 0.1, -1.0]} rotY={0.15} scale={S} pose={{...idle(t), armR: [kf(q, [[0.3, 0], [0.8, -1.5]]), 0, 0], headTurn: 0.4, headTilt: 0.08}} expr={ex(q, [[0, 'shock'], [0.45, 'smile'], [1.1, 'sad']])} />
        </>
      )}
    </>,
    {white: kf(t, [[T - 0.16, 0], [T, 1], [T + 0.45, 0]])},
  );
};

// ---------------------------------------------------------------- 10. now his reflection is Zoe (same framing as the waving scene)
const now = (t: number): Shot => {
  const x = -1.05;
  const w = 0.12 + 0.3 * Math.sin(t * 5.5);
  const up = kf(t, [[0.1, 0], [0.5, 1]]);
  const p: Pose = {...idle(t), armR: [-2.6 * up, 0, w * up], headTilt: 0.08, headTurn: 0};
  const cam = camMix(aim([3.1, 4.2, 7.6], [x + 0.4, 2.7, 0], 780, 500, 46), aim([2.6, 3.7, 5.4], [x, 2.95, -1.7], 700, 540, 40), clamp(t / 2.3));
  return room(
    cam,
    <>
      <Mirror t={t} glow={0.85} frost={0.08} />
      <Blocky look={LEO} pos={[x, 0, 1.7]} rotY={PI} scale={S} pose={p} expr="sad" />
      <Refl look={ZOE_IN} pos={[x, 0, 1.7]} rotY={PI} scale={S} pose={p} expr="sad" />
    </>,
  );
};

// ---------------------------------------------------------------- 11. and the wrong Leo is still out there
const end = (t: number): Shot => {
  const rise = kf(t, [[0.25, 0], [1.2, 1]]);
  const off = t > 2.25 ? 1 : t > 2.05 && t < 2.12 ? 1 : 0;
  const palm = kf(t, [[1.5, 0], [1.68, 1]], easeOut);
  const grin = t > 1.6;
  const cam = camMix(aim([0.5, 5.7, 11.6], [0, 4.9, 0], 700, 540, 48), aim([0.1, 5.5, 9.9], [0, 5.0, 0], 690, 540, 46), kf(t, [[0, 0], [3.6, 1]]));
  return room(
    cam,
    <>
      <Floor />
      <WindowWall />
      <LampStand p={[-3.5, 0, 1.0]} on={off ? 0 : 1} />
      <Bed p={[4.9, 0, 3.6]} />
      <Flip
        look={WRONG_NIGHT}
        pos={[0, mix(-3.3, 0.6, rise), -1.35]}
        scale={0.95}
        pose={{headTilt: kf(t, [[1.6, 0], [2.0, 0.2]]), lean: 0.05, armL: [-2.2 * palm, 0, 0.12], armR: [-2.2 * kf(t, [[1.95, 0], [2.15, 1]], easeOut), 0, -0.12]}}
        expr={grin ? 'creepy' : 'smile'}
      />
      <pointLight position={[0, 6.5, -3.2]} color="#b8dcff" intensity={14 * rise} distance={8} decay={2} />
      <pointLight position={[0, 4.4, 0.9]} color="#4aa8ff" intensity={7 * rise} distance={6} decay={2} />
      <Blocky
        look={LEO}
        pos={[0.05, 0, 4.0]}
        scale={0.54}
        pose={{...(t > 2.0 ? shake(t) : idle(t)), headNod: kf(t, [[0, 0.2], [1.7, 0.2], [1.95, 0]]), headTurn: kf(t, [[2.0, 0], [2.3, 0.35]])}}
        expr={ex(t, [[0, 'sad'], [1.75, 'shock'], [2.2, 'scared']])}
      />
    </>,
    {dark: 0.55 * off},
  );
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, wave, grab, swap, nobody, back, run, rule, trade, now, end};
