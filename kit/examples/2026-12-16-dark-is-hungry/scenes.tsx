import React from 'react';
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {Blocky, CAST, Expr, Look, Pose} from './Blocky';
import {clamp, kf, kf3, rng, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night';
  focus: V3;
  node: React.ReactNode;
  dark?: number; // 0..1 (a bit over 1 is darker still)
  black?: number;
  white?: number;
  whiteColor?: string;
  noMoon?: boolean;
}

// 2026-12-16 "the dark is hungry": a playground at night, pools of lamp light = safe, a giant face made of darkness
// with glowing magenta eyes and blocky hands that stop at the edge of the light, and Mia's little star night light.
const PI = Math.PI;
const OFF: V3 = [300, 0, 0]; // far from town: everything below is in local coordinates around this point
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a: V3): V3 => mul(a, 1 / Math.hypot(a[0], a[1], a[2]));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const faceTo = (a: V3, b: V3) => Math.atan2(b[0] - a[0], b[2] - a[2]);
const smooth = (x: number) => {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
};

const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({walk: (t * speed * 2.3) / Math.max(0.5, scale), walkAmp: amp});
const runPose = (t: number, speed: number, scale: number): Pose => ({...walkPose(t, speed, scale, 1.3), lean: 0.16});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const shiver = (t: number, seed = 0): Pose => ({
  bob: Math.sin(t * 24 + seed) * 0.02,
  headTilt: Math.sin(t * 21 + seed) * 0.03,
  roll: Math.sin(t * 27 + seed) * 0.008,
});
const laugh = (t: number, seed = 0): Pose => ({bob: Math.abs(Math.sin(t * 16 + seed)) * 0.16, headNod: -0.2 + Math.sin(t * 16 + seed) * 0.05});

/** camera at pos, looking so that `target` shows at screen pixel (px, py) of 1080x1920 */
type Cam = {pos: V3; look: V3; fov: number};
const aim = (pos: V3, target: V3, py: number, px = 540, fov = 50): Cam => {
  const F = 960 / Math.tan((fov / 2) * (PI / 180));
  const d = sub(target, pos);
  const yaw = Math.atan2(d[0], d[2]) + Math.atan((px - 540) / F);
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) - Math.atan((960 - py) / F);
  return {pos, look: [pos[0] + Math.sin(yaw) * Math.cos(pitch) * 10, pos[1] + Math.sin(pitch) * 10 - 0.4, pos[2] + Math.cos(yaw) * Math.cos(pitch) * 10], fov};
};
const camMix = (a: Cam, b: Cam, k: number): Cam => ({pos: mix3(a.pos, b.pos, k), look: mix3(a.look, b.look, k), fov: mix(a.fov, b.fov, k)});
/** world position + size of a sprite that shows at screen pixel (x, y) with radius r px */
const at2d = (cam: Cam, x: number, y: number, r: number, dist: number) => {
  const F = 960 / Math.tan((cam.fov / 2) * (PI / 180));
  const f = norm(sub([cam.look[0], cam.look[1] + 0.4, cam.look[2]], cam.pos));
  const right = norm(cross(f, [0, 1, 0]));
  const up = cross(right, f);
  const d = norm(add(add(f, mul(right, (x - 540) / F)), mul(up, (960 - y) / F)));
  return {pos: add(cam.pos, mul(d, dist)), size: ((2 * r) / F) * dist};
};

// ---------------------------------------------------------------- textures
const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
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
const addSprite = (map: THREE.Texture, o: Partial<THREE.SpriteMaterialParameters> = {}) =>
  new THREE.SpriteMaterial({map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, ...o});

// ---------------------------------------------------------------- the Dark: a giant face made of darkness
interface DarkState {
  eyes?: number; // 0 closed .. 1 wide open
  lx?: number; // pupils -1..1
  ly?: number;
  grin?: number; // 0 no mouth .. 1 wide grin
  open?: number; // 0 grin .. 1 wide open mouth
}
const q = (x: number, n: number) => Math.round(x * n) / n;
const faceCache = new Map<string, THREE.SpriteMaterial>();
const darkMat = (s: Required<DarkState>) => {
  const st = {eyes: q(clamp(s.eyes), 10), lx: q(clamp(s.lx, -1, 1), 5), ly: q(clamp(s.ly, -1, 1), 5), grin: q(clamp(s.grin), 6), open: q(clamp(s.open), 8)};
  const key = Object.values(st).join('|');
  let m = faceCache.get(key);
  if (m) return m;
  const N = 768;
  const tex = canvasTex(N, N, (g) => {
    g.translate(N / 2, N / 2);
    const k = N / 1024;
    g.scale(k, k);
    // lumpy smoke body with a violet rim
    const r = rng(5);
    const lumps = Array.from({length: 15}, (_, i) => {
      const a = (i / 15) * PI * 2 + r() * 0.2;
      const R = 285 + r() * 45;
      return [Math.cos(a) * R, Math.sin(a) * R * 0.94, 92 + r() * 40];
    });
    g.shadowColor = '#c04bff';
    g.shadowBlur = 46 * k;
    g.fillStyle = '#1a0a38';
    lumps.forEach(([x, y, rr]) => {
      g.beginPath();
      g.arc(x, y, rr, 0, PI * 2);
      g.fill();
    });
    g.shadowBlur = 0;
    const bg = g.createRadialGradient(0, 0, 40, 0, 0, 430);
    bg.addColorStop(0, '#12062a');
    bg.addColorStop(0.7, '#0d0420');
    bg.addColorStop(1, '#2a0f58');
    g.fillStyle = bg;
    lumps.forEach(([x, y, rr]) => {
      g.beginPath();
      g.arc(x * 0.985, y * 0.985, rr - 7, 0, PI * 2);
      g.fill();
    });
    g.beginPath();
    g.ellipse(0, 0, 330, 312, 0, 0, PI * 2);
    g.fill();
    // eyes: big slanted glowing shapes
    [-1, 1].forEach((sd) => {
      g.save();
      g.translate(sd * 158, -88);
      g.rotate(sd * 0.2);
      const h = 112 * st.eyes;
      g.shadowColor = '#ff4df0';
      g.shadowBlur = 70 * k;
      if (st.eyes < 0.08) {
        g.restore();
        return;
      }
      const eye = () => {
        g.beginPath();
        g.moveTo(-sd * 118, h * 0.2);
        g.quadraticCurveTo(-sd * 20, -h * 0.75, sd * 122, -h * 0.75);
        g.quadraticCurveTo(sd * 128, h * 0.95, 0, h * 0.98);
        g.quadraticCurveTo(-sd * 84, h * 0.9, -sd * 118, h * 0.2);
        g.closePath();
      };
      const eg = g.createRadialGradient(0, 0, 6, 0, 0, 130);
      eg.addColorStop(0, '#fff3ff');
      eg.addColorStop(0.45, '#ff9df6');
      eg.addColorStop(1, '#e02cf0');
      g.fillStyle = eg;
      eye();
      g.fill();
      g.fill();
      g.shadowBlur = 0;
      eye();
      g.clip();
      // pupil
      g.fillStyle = '#1a0430';
      g.beginPath();
      g.ellipse(sd * 6 + st.lx * 46, h * 0.12 - st.ly * h * 0.4, 26, 40 * Math.min(1, st.eyes + 0.2), 0, 0, PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(sd * 6 + st.lx * 46 - 9, h * 0.12 - st.ly * h * 0.4 - 14, 8, 0, PI * 2);
      g.fill();
      g.restore();
    });
    // mouth: a glowing jagged grin that can open wide
    if (st.grin > 0.05) {
      const w = 120 + 130 * st.grin;
      const my = 78;
      const up = 50 * (1 - st.open * 0.8);
      const dn = 120 + 190 * st.open;
      const top = (x: number) => my + up * (1 - (x / w) ** 2);
      const bot = (x: number) => my + dn * (1 - (x / w) ** 2);
      const path = () => {
        g.beginPath();
        for (let i = 0; i <= 30; i++) {
          const x = -w + (i / 30) * 2 * w;
          g.lineTo(x, top(x));
        }
        for (let i = 30; i >= 0; i--) {
          const x = -w + (i / 30) * 2 * w;
          g.lineTo(x, bot(x));
        }
        g.closePath();
      };
      g.shadowColor = '#ff4df0';
      g.shadowBlur = 60 * k;
      const mg = g.createLinearGradient(0, my, 0, my + dn);
      mg.addColorStop(0, '#ffb3fa');
      mg.addColorStop(0.5, '#f03df0');
      mg.addColorStop(1, '#8a1be0');
      g.fillStyle = mg;
      path();
      g.fill();
      g.shadowBlur = 0;
      g.save();
      path();
      g.clip();
      g.fillStyle = '#12062a';
      const n = 7;
      const tw = (2 * w) / n;
      for (let i = 0; i < n; i++) {
        const x = -w + (i + 0.5) * tw;
        const th = 46 * (1 - Math.abs(x / w) * 0.45);
        g.beginPath();
        g.moveTo(x - tw * 0.42, top(x - tw * 0.42) - 14);
        g.lineTo(x + tw * 0.42, top(x + tw * 0.42) - 14);
        g.lineTo(x, top(x) + th);
        g.fill();
        const x2 = x + tw / 2;
        g.beginPath();
        g.moveTo(x2 - tw * 0.4, bot(x2 - tw * 0.4) + 14);
        g.lineTo(x2 + tw * 0.4, bot(x2 + tw * 0.4) + 14);
        g.lineTo(x2, bot(x2) - th * 0.85);
        g.fill();
      }
      g.restore();
    }
  });
  m = new THREE.SpriteMaterial({map: tex, transparent: true, depthWrite: false, fog: false});
  faceCache.set(key, m);
  return m;
};
const hazeTex = softTex('150,40,255', 256);
/** the Dark's face at screen pixel (x, y), radius r px */
const Dark: React.FC<{cam: Cam; x: number; y: number; r: number; dist?: number; haze?: number} & DarkState> = ({cam, x, y, r, dist = 30, haze = 0.75, eyes = 1, lx = 0, ly = -0.6, grin = 1, open = 0}) => {
  const hm = React.useMemo(() => addSprite(hazeTex), []);
  if (eyes < 0.06 && grin < 0.06) return null;
  const p = at2d(cam, x, y, r * 1.18, dist);
  const p2 = at2d(cam, x, y, r * 1.18, dist + 0.6);
  hm.opacity = haze * clamp(eyes * 3);
  return (
    <>
      <sprite material={hm} position={p2.pos} scale={[p.size * 2.5, p.size * 2.5, 1]} renderOrder={-2} />
      <sprite material={darkMat({eyes, lx, ly, grin, open})} position={p.pos} scale={[p.size, p.size, 1]} renderOrder={-1} />
    </>
  );
};

// little pairs of eyes in the dark
const eyesTex = canvasTex(256, 128, (g) => {
  g.shadowColor = '#ff4df0';
  g.shadowBlur = 22;
  g.fillStyle = '#ffb8fb';
  [-1, 1].forEach((s) => {
    g.save();
    g.translate(128 + s * 50, 64);
    g.rotate(s * -0.22);
    g.beginPath();
    g.ellipse(0, 0, 30, 18, 0, 0, PI * 2);
    g.fill();
    g.fill();
    g.restore();
  });
});
const eyesMat = new THREE.SpriteMaterial({map: eyesTex, transparent: true, depthWrite: false, fog: false});
const Eyes: React.FC<{p: V3; s?: number; k?: number}> = ({p, s = 1.4, k = 1}) => (k <= 0.3 ? null : <sprite material={eyesMat} position={p} scale={[s, s * 0.5 * k, 1]} />);

// ---------------------------------------------------------------- the Dark's blocky hands
const G = {
  rb: new RoundedBoxGeometry(1, 1, 1, 3, 0.16),
  box: new THREE.BoxGeometry(1, 1, 1),
  ball: new THREE.SphereGeometry(1, 20, 16),
  disc: new THREE.CircleGeometry(1, 64),
  plane: new THREE.PlaneGeometry(1, 1),
};
const handMat = new THREE.MeshStandardMaterial({color: '#2a1554', emissive: '#7a2cf0', emissiveIntensity: 0.8, roughness: 0.6});
const armMat = new THREE.MeshStandardMaterial({color: '#180a34', emissive: '#4a14a0', emissiveIntensity: 0.35, roughness: 0.8});
const armMat2 = new THREE.MeshStandardMaterial({color: '#0d0520', emissive: '#260a58', emissiveIntensity: 0.3, roughness: 0.9});
const nailMat = new THREE.MeshStandardMaterial({color: '#ff8df5', emissive: '#ff4df0', emissiveIntensity: 1.2, roughness: 0.4});
const M: React.FC<{g?: THREE.BufferGeometry; m: THREE.Material; p?: V3; r?: V3; s?: V3 | number}> = ({g = G.rb, m, p, r, s}) => (
  <mesh geometry={g} material={m} position={p} rotation={r} scale={s as any} />
);
/** fingers point along local +z, palm down; curl 0 flat .. 1 gripping */
const Hand: React.FC<{p: V3; rotY: number; s?: number; curl?: number; t?: number; tilt?: number; flip?: boolean}> = ({p, rotY, s = 1, curl = 0.35, t = 0, tilt = 0, flip}) => (
  <group position={p} rotation={[tilt, rotY, 0]} scale={[flip ? -s : s, s, s]}>
    <M m={handMat} p={[0, 0.55, 0]} s={[2.0, 0.6, 1.6]} />
    <M m={armMat} p={[0, 0.62, -2.2]} s={[1.35, 0.62, 3.2]} />
    <M m={armMat2} p={[0, 0.8, -5.4]} s={[1.4, 0.64, 4.2]} />
    {[-0.75, -0.25, 0.25, 0.75].map((x, i) => {
      const c = curl + 0.12 * Math.max(0, Math.sin(t * 9 - i * 0.9));
      return (
        <group key={i} position={[x, 0.6, 0.72]} rotation-x={-0.25 + c * 0.9}>
          <M m={handMat} p={[0, 0, 0.42]} s={[0.42, 0.42, 0.95]} />
          <group position={[0, 0, 0.82]} rotation-x={0.35 + c * 0.9}>
            <M m={handMat} p={[0, 0, 0.36]} s={[0.38, 0.38, 0.85]} />
            <M m={nailMat} p={[0, 0.14, 0.66]} s={[0.26, 0.14, 0.26]} />
          </group>
        </group>
      );
    })}
    <group position={[1.0, 0.5, 0.1]} rotation={[0.1, 0.8, 0]}>
      <M m={handMat} p={[0, 0, 0.45]} s={[0.42, 0.42, 1.0]} />
    </group>
  </group>
);

// ---------------------------------------------------------------- lamp light = safe
const poolTex = canvasTex(512, 512, (g) => {
  const gr = g.createRadialGradient(256, 256, 0, 256, 256, 256);
  gr.addColorStop(0, 'rgba(255,214,130,0.55)');
  gr.addColorStop(0.7, 'rgba(255,196,100,0.42)');
  gr.addColorStop(0.9, 'rgba(255,200,110,0.62)');
  gr.addColorStop(0.955, 'rgba(255,236,180,0.95)');
  gr.addColorStop(1, 'rgba(255,200,110,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
});
const coneTex = canvasTex(4, 256, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, 'rgba(255,225,150,0.75)');
  gr.addColorStop(0.5, 'rgba(255,205,120,0.28)');
  gr.addColorStop(1, 'rgba(255,200,110,0.1)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
});
const lampGlow = softTex('255,214,140');
const metal = new THREE.MeshStandardMaterial({color: '#3a3f55', roughness: 0.5, metalness: 0.2});
const LAMP_H = 7.6;
const Lamp: React.FC<{at: V3; r?: number; power?: number; side?: number; front?: number; cone?: boolean; far?: boolean; h?: number; post?: boolean}> = ({at, r = 3, power = 1, side = 1, front = 1, cone = true, far, h = LAMP_H, post = true}) => {
  const k = (h / LAMP_H) ** 2;
  const m = React.useMemo(
    () => ({
      pool: new THREE.MeshBasicMaterial({map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false}),
      cone: new THREE.MeshBasicMaterial({map: coneTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false}),
      glow: addSprite(lampGlow),
      bulb: new THREE.MeshStandardMaterial({color: '#ffe2a0', emissive: '#ffcf7a', emissiveIntensity: 2}),
      t1: new THREE.Object3D(),
      t2: new THREE.Object3D(),
    }),
    [],
  );
  m.pool.opacity = power;
  m.cone.opacity = 0.55 * power;
  m.glow.opacity = power;
  m.bulb.emissiveIntensity = 2.2 * power;
  const geo = React.useMemo(() => new THREE.CylinderGeometry(0.06, 1, 1, 48, 1, true).translate(0, 0.5, 0), []);
  return (
    <group position={at}>
      {/* pole and arm */}
      {post && <mesh geometry={G.box} material={metal} position={[side * 2.35, h / 2, -0.6]} scale={[0.24, h, 0.24]} />}
      <mesh geometry={G.box} material={metal} position={[side * 1.1, h + 0.1, -0.3]} scale={[2.7, 0.18, 0.2]} rotation-y={side * 0.22} />
      <mesh geometry={G.box} material={m.bulb} position={[0, h - 0.1, 0]} scale={[0.8, 0.34, 0.6]} />
      <sprite material={m.glow} position={[0, h - 0.2, 0.2]} scale={[4.4, 4.4, 1]} />
      <mesh geometry={G.disc} material={m.pool} rotation-x={-PI / 2} position={[0, 0.12, 0]} scale={[r, r, 1]} />
      {cone && <mesh geometry={geo} material={m.cone} scale={[r, h - 0.2, r]} position={[0, 0.12, 0]} />}
      <primitive object={m.t1} position={[0, 0, 0]} />
      <spotLight position={[0, h, 0]} target={m.t1} angle={Math.atan(r / h)} penumbra={0.12} intensity={(far ? 420 : 185) * power * k} distance={h * 2.2} decay={2} color="#ffd79a" />
      {!far && (
        <>
          <primitive object={m.t2} position={[0, 1.8, 0]} />
          <spotLight position={[0, 4.6, 8]} target={m.t2} angle={Math.min(0.42, Math.atan((r * 0.95) / 8.5))} penumbra={0.6} intensity={170 * power * front} distance={14} decay={2} color="#ffdcae" />
        </>
      )}
    </group>
  );
};
/** a lamp that flickers: short dips at the given times */
const flick = (t: number, times: number[], base = 1) => {
  let k = base;
  times.forEach((x) => {
    if (t > x && t < x + 0.14) k = Math.min(k, 0.25);
    if (t > x + 0.2 && t < x + 0.27) k = Math.min(k, 0.5);
  });
  return k;
};

// ---------------------------------------------------------------- Mia's night light: a little star with a sleepy face
const TEAL = '#8ffff0';
const starGeo = (() => {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = PI / 2 + (i * PI) / 5;
    const r = i % 2 ? 0.52 : 1;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, {depth: 0.28, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.14, bevelSegments: 3}).translate(0, 0, -0.14);
})();
const smileGeo = new THREE.TorusGeometry(0.2, 0.045, 8, 18, PI).rotateZ(PI);
const inkMat = new THREE.MeshBasicMaterial({color: '#0d4a55'});
const blushM = new THREE.MeshBasicMaterial({color: '#ff9db8'});
const tealGlow = softTex('120,255,236');
const bubbleTex = canvasTex(512, 512, (g) => {
  const gr = g.createRadialGradient(256, 256, 0, 256, 256, 256);
  gr.addColorStop(0, 'rgba(120,255,236,0.34)');
  gr.addColorStop(0.6, 'rgba(110,245,235,0.16)');
  gr.addColorStop(0.9, 'rgba(120,255,240,0.3)');
  gr.addColorStop(0.965, 'rgba(190,255,248,0.85)');
  gr.addColorStop(1, 'rgba(120,255,236,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
});
const tealPool = canvasTex(512, 512, (g) => {
  const gr = g.createRadialGradient(256, 256, 0, 256, 256, 256);
  gr.addColorStop(0, 'rgba(120,255,236,0.6)');
  gr.addColorStop(0.85, 'rgba(90,230,220,0.35)');
  gr.addColorStop(0.95, 'rgba(190,255,248,0.95)');
  gr.addColorStop(1, 'rgba(120,255,236,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
});
const Star: React.FC<{p: V3; s?: number; rotY?: number; power?: number; bubble?: number; ground?: V3; t: number; light?: number}> = ({p, s = 0.42, rotY = 0, power = 1, bubble = 0, ground, t, light = 1}) => {
  const m = React.useMemo(
    () => ({
      star: new THREE.MeshStandardMaterial({color: '#d8fff8', emissive: '#4fe6d6', emissiveIntensity: 0.8, roughness: 0.35}),
      glow: addSprite(tealGlow),
      bub: addSprite(bubbleTex),
      pool: new THREE.MeshBasicMaterial({map: tealPool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false}),
    }),
    [],
  );
  const pw = power * (1 + 0.05 * Math.sin(t * 5));
  m.star.emissiveIntensity = 0.8 * pw;
  m.star.color.set(power > 0.5 ? '#d8fff8' : '#31565c');
  m.glow.opacity = 0.9 * pw;
  m.bub.opacity = 0.75 * pw;
  m.pool.opacity = 0.8 * pw;
  return (
    <>
      <group position={p} rotation={[0, rotY, Math.sin(t * 2) * 0.06]} scale={s}>
        <mesh geometry={starGeo} material={m.star} />
        <mesh geometry={G.ball} material={inkMat} position={[-0.24, 0.1, 0.3]} scale={[0.08, 0.11, 0.05]} />
        <mesh geometry={G.ball} material={inkMat} position={[0.24, 0.1, 0.3]} scale={[0.08, 0.11, 0.05]} />
        <mesh geometry={smileGeo} material={inkMat} position={[0, -0.06, 0.3]} scale={0.8} />
        <mesh geometry={G.ball} material={blushM} position={[-0.42, -0.06, 0.29]} scale={[0.09, 0.06, 0.04]} />
        <mesh geometry={G.ball} material={blushM} position={[0.42, -0.06, 0.29]} scale={[0.09, 0.06, 0.04]} />
      </group>
      <sprite material={m.glow} position={p} scale={[s * 7, s * 7, 1]} />
      {bubble > 0 && ground && (
        <>
          <sprite material={m.bub} position={[ground[0], 1.95, ground[2]]} scale={[bubble * 2, bubble * 2.15, 1]} />
          <mesh geometry={G.disc} material={m.pool} rotation-x={-PI / 2} position={[ground[0], 0.13, ground[2]]} scale={[bubble, bubble, 1]} />
        </>
      )}
      <pointLight position={[p[0] + Math.sin(rotY) * 1.3, p[1] + 0.5, p[2] + Math.cos(rotY) * 1.3]} color="#d4fff4" intensity={13.5 * pw * light} distance={8} decay={2} />
    </>
  );
};
const holdPose: Pose = {armL: [-1.05, 0, 0.78], armR: [-1.05, 0, -0.78]};
/** walking while holding the star: the arms stay still */
const holdWalk = (t: number, speed: number, s: number, amp: number): Pose => {
  const w = (t * speed * 2.3) / Math.max(0.5, s);
  const sw = Math.sin(w) * 0.6 * amp;
  return {walk: w, walkAmp: amp, armL: [-1.05 + sw, 0, 0.78], armR: [-1.05 - sw, 0, -0.78]};
};
/** where the star sits when a kid at `pos` holds it in front of the chest */
const held = (pos: V3, rotY: number, s: number, up = 2.95, out = 1.85): V3 => [pos[0] + Math.sin(rotY) * out * s, pos[1] + up * s, pos[2] + Math.cos(rotY) * out * s];

// ---------------------------------------------------------------- the playground
const groundTex = canvasTex(512, 512, (g) => {
  g.fillStyle = '#8d86a8';
  g.fillRect(0, 0, 512, 512);
  const r = rng(12);
  for (let i = 0; i < 2200; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(40,30,70,0.12)' : 'rgba(255,255,255,0.1)';
    g.fillRect(r() * 512, r() * 512, 3, 3);
  }
  g.strokeStyle = 'rgba(40,30,70,0.35)';
  g.lineWidth = 5;
  g.strokeRect(0, 0, 512, 512);
});
groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping;
groundTex.repeat.set(100, 100);
const groundMat = new THREE.MeshStandardMaterial({map: groundTex, roughness: 0.9});
const domeTex = canvasTex(4, 256, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#04020c');
  gr.addColorStop(0.4, '#0a0520');
  gr.addColorStop(0.5, '#1c0c44');
  gr.addColorStop(0.56, '#0a0520');
  gr.addColorStop(1, '#04020c');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
});
const domeMat = new THREE.MeshBasicMaterial({map: domeTex, side: THREE.BackSide, fog: false, depthWrite: false});
const domeGeo = new THREE.SphereGeometry(95, 32, 32);
const paint = (c: string) => new THREE.MeshStandardMaterial({color: c, roughness: 0.45});
const PM = {red: paint('#ff4d5e'), blue: paint('#3f8cff'), yellow: paint('#ffc93c'), wood: paint('#b5773f'), steel: paint('#aab4cc')};
const Swings: React.FC<{p: V3; t: number; rotY?: number}> = ({p, t, rotY = 0}) => (
  <group position={p} rotation-y={rotY}>
    {[-2.6, 2.6].map((x) => (
      <group key={x} position={[x, 0, 0]}>
        <M m={PM.red} p={[0, 2.3, 0.8]} r={[-0.33, 0, 0]} s={[0.26, 5, 0.26]} />
        <M m={PM.red} p={[0, 2.3, -0.8]} r={[0.33, 0, 0]} s={[0.26, 5, 0.26]} />
      </group>
    ))}
    <M m={PM.red} p={[0, 4.6, 0]} s={[5.6, 0.26, 0.26]} />
    {[-1.2, 1.2].map((x, i) => (
      <group key={x} position={[x, 4.6, 0]} rotation-x={Math.sin(t * 2.6 + i) * 0.35}>
        <M g={G.box} m={PM.steel} p={[-0.5, -1.6, 0]} s={[0.06, 3.2, 0.06]} />
        <M g={G.box} m={PM.steel} p={[0.5, -1.6, 0]} s={[0.06, 3.2, 0.06]} />
        <M m={PM.yellow} p={[0, -3.2, 0]} s={[1.3, 0.16, 0.6]} />
      </group>
    ))}
  </group>
);
const Slide: React.FC<{p: V3; rotY?: number}> = ({p, rotY = 0}) => (
  <group position={p} rotation-y={rotY}>
    <M m={PM.blue} p={[0, 1.9, 1.4]} r={[0.72, 0, 0]} s={[1.5, 0.2, 5.2]} />
    <M m={PM.yellow} p={[-0.8, 2.15, 1.4]} r={[0.72, 0, 0]} s={[0.18, 0.5, 5.2]} />
    <M m={PM.yellow} p={[0.8, 2.15, 1.4]} r={[0.72, 0, 0]} s={[0.18, 0.5, 5.2]} />
    <M m={PM.red} p={[0, 3.6, -1.1]} s={[1.8, 0.2, 1.4]} />
    {[-0.8, 0.8].map((x) => (
      <M key={x} m={PM.red} p={[x, 2.4, -1.7]} s={[0.2, 4.8, 0.2]} />
    ))}
    {[0.7, 1.5, 2.3, 3.0].map((y) => (
      <M key={y} m={PM.steel} p={[0, y, -1.7]} s={[1.6, 0.14, 0.14]} />
    ))}
  </group>
);
const Bench: React.FC<{p: V3; rotY?: number}> = ({p, rotY = 0}) => (
  <group position={p} rotation-y={rotY}>
    <M m={PM.wood} p={[0, 1.0, 0]} s={[4.4, 0.24, 1.1]} />
    <M m={PM.wood} p={[-1.75, 0.5, 0]} s={[0.3, 1.0, 0.9]} />
    <M m={PM.wood} p={[1.75, 0.5, 0]} s={[0.3, 1.0, 0.9]} />
  </group>
);

const set = (cam: Cam, focus: V3, node: React.ReactNode, o: Partial<Shot> = {}): Shot => ({
  cam: {pos: add(cam.pos, OFF), look: add(cam.look, OFF), fov: cam.fov},
  focus: add(focus, OFF),
  noMoon: true,
  dark: 1.08,
  node: (
    <group position={OFF}>
      <mesh geometry={domeGeo} material={domeMat} position={[cam.pos[0], 0, cam.pos[2]]} renderOrder={-5} />
      <mesh geometry={G.plane} material={groundMat} rotation-x={-PI / 2} position={[0, 0.09, 0]} scale={[400, 400, 1]} />
      {node}
    </group>
  ),
  ...o,
});

// soft dark smoke that closes over someone / puffs away
const puffTex = canvasTex(128, 128, (g) => {
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, 'rgba(16,6,40,1)');
  gr.addColorStop(0.45, 'rgba(26,10,62,0.95)');
  gr.addColorStop(0.75, 'rgba(58,20,120,0.5)');
  gr.addColorStop(1, 'rgba(80,30,160,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
});
const Smoke: React.FC<{p: V3; k: number; out?: number; t: number; s?: number}> = ({p, k, out = 0, t, s = 1}) => {
  const mt = React.useMemo(() => new THREE.SpriteMaterial({map: puffTex, transparent: true, depthWrite: false, fog: false}), []);
  mt.opacity = clamp(k * 1.6) * (1 - out);
  if (k <= 0.01 || out >= 1) return null;
  const r = rng(9);
  return (
    <>
      {Array.from({length: 30}, (_, i) => {
        const a = r() * PI * 2 + t * (1.5 + r() * 2);
        const h = r() * 3.9;
        const rad = mix(3.4, 0.35 + r() * 0.75, smooth(k)) + out * 2.2;
        const sz = (0.9 + r() * 0.9) * (0.6 + 0.6 * k) * s;
        return <sprite key={i} material={mt} position={[p[0] + Math.cos(a) * rad, p[1] + 0.2 + h, p[2] + Math.sin(a) * rad * 0.7 + 0.35]} scale={[sz, sz, 1]} />;
      })}
    </>
  );
};

const S = {leo: 0.6, zoe: 0.58, mia: 0.6, sam: 0.62, ben: 0.6};

// ---------------------------------------------------------------- 1. hook
const hook = (t: number): Shot => {
  const cam = camMix(aim([0, 2.2, 13.9], [0, 0, 0], 1800), aim([0, 2.2, 13.1], [0, 0, 0], 1825), smooth(t / 2.4));
  const pw = flick(t, [0.5, 1.75]);
  const hungry = kf(t, [[1.55, 0], [1.85, 0.85], [2.15, 0.85], [2.35, 0.4]]);
  const jolt = t > 0.45 && t < 0.75 ? Math.sin((t - 0.45) * 10.5) * 0.35 : 0;
  return set(cam, [0, 0, 0], (
    <>
      <Dark cam={cam} x={540 + Math.sin(t * 1.6) * 10} y={715 + Math.sin(t * 2.2) * 8} r={kf(t, [[0, 315], [2.4, 350]])} eyes={kf(t, [[0, 0.85], [0.3, 1]])} lx={Math.sin(t * 2.4) * 0.4} ly={-0.8} open={hungry} />
      <Lamp at={[0, 0, 0]} r={3.05} power={pw} h={15} cone={false} front={2.3} post={false} />
      <Hand p={[-3.75, 0.1, 0.9]} rotY={PI / 2 + 0.15} s={0.72} t={t} curl={0.4} />
      <Hand p={[kf(t, [[0.3, 5.6], [0.5, 3.75]]), kf(t, [[0.3, 1.5], [0.5, 0.1]], (x) => x * x), 0.9]} rotY={-PI / 2 - 0.15} s={0.72} t={t + 0.5} curl={0.4} flip />
      <Blocky look={CAST.leo} pos={[-1.05, jolt, 0.1]} rotY={0.12} scale={S.leo} pose={{...shiver(t, 1), armL: [-0.7, 0, 0.3], armR: [-0.9, 0, -0.25], headTurn: kf(t, [[0.4, 0], [0.6, 0.35]])}} expr="scared" />
      <Blocky look={CAST.zoe} pos={[1.05, jolt * 0.9, 0.1]} rotY={-0.12} scale={S.zoe} pose={{...shiver(t, 3), armL: [-0.9, 0, 0.25], armR: [-0.7, 0, -0.3], headTurn: kf(t, [[0.4, 0], [0.6, 0.3]])}} expr="scared" />
    </>
  ));
};

// ---------------------------------------------------------------- 2. a ball rolls out of the light... gulp
const ballMat = new THREE.MeshStandardMaterial({color: '#ff3b46', emissive: '#ff2030', emissiveIntensity: 0.35, roughness: 0.35});
const ballMat2 = new THREE.MeshStandardMaterial({color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.25, roughness: 0.35});
const rule = (t: number): Shot => {
  const cam = aim([0, 3.6, 12.5], [0.4, 0, -2], 1330);
  const gulp = 1.5;
  const mouth = at2d(cam, 560, 790, 10, 24).pos;
  const roll = clamp(t / 0.95);
  const zb = mix(0.6, -5.2, roll);
  const fly = smooth((t - 0.95) / (gulp - 0.95));
  const bp: V3 = fly > 0 ? add(mix3([0.3, 0.62, -5.2], mouth, fly), [0, Math.sin(fly * PI) * 1.2, 0]) : [mix(0.1, 0.3, roll), 0.62, zb];
  const open = kf(t, [[0.75, 0], [1.0, 1], [gulp, 1], [gulp + 0.1, 0]]);
  const chew = t > gulp ? Math.abs(Math.sin((t - gulp) * 14)) * 0.25 * clamp(1 - (t - gulp) / 0.6) : 0;
  return set(cam, [0, 0, 0], (
    <>
      <Dark cam={cam} x={560} y={640 + chew * 40} r={kf(t, [[0, 300], [gulp, 340], [gulp + 0.12, 320]])} dist={26} eyes={t > gulp + 0.05 ? 0.4 : 1} lx={0.1} ly={t < gulp ? -0.9 : -0.2} open={Math.max(open, chew)} />
      <Lamp at={[0, 0, 0]} r={3.2} power={1} front={0.5} cone={false} />
      {t < gulp && (
        <group position={bp} rotation-x={-t * 9} scale={fly > 0 ? mix(0.62, 0.85, fly) : 0.62}>
          <mesh geometry={G.ball} material={ballMat} />
          <mesh geometry={G.ball} material={ballMat2} scale={[1.02, 0.28, 1.02]} />
        </group>
      )}
      <Blocky look={CAST.leo} pos={[-1.6, 0, 0.9]} rotY={PI - 0.35} scale={S.leo} pose={{...shiver(t, 1), armR: [-1.3 * clamp(1.4 - t), 0, 0.1], headTurn: -0.2}} expr="shock" />
      <Blocky look={CAST.zoe} pos={[1.95, 0, 1.0]} rotY={PI + 0.45} scale={S.zoe} pose={{...shiver(t, 2), headTurn: t > gulp ? 0.5 : 0.1}} expr="shock" />
    </>
  ));
};

// ---------------------------------------------------------------- 3. Sam laughs at Mia's night light
const tease = (t: number): Shot => {
  const cam = camMix(aim([0, 2.6, 11.4], [0, 2.9, 0], 740), aim([0.2, 2.5, 10.2], [0.1, 2.9, 0], 730), smooth(t / 2.6));
  const babies = t > 1.6;
  const mp: V3 = [-1.2, 0, 0.1];
  const mr = 0.42;
  const sp: V3 = [1.25, 0, 0];
  return set(cam, [0, 0, 0], (
    <>
      <Dark cam={cam} x={545} y={430} r={170} dist={44} haze={0.5} eyes={kf(t, [[1.5, 0], [1.8, 0.75], [2.9, 1]])} lx={-0.6} ly={-0.6} grin={kf(t, [[1.9, 0], [2.2, 0.8]])} />
      <Lamp at={[0, 0, 0]} r={3.4} power={0.9} cone={false} front={0.8} />
      <Blocky look={CAST.mia} pos={mp} rotY={mr} scale={S.mia} pose={{...idle(t), ...holdPose, headNod: 0.16, headTurn: babies ? 0.25 : 0}} expr="sad" />
      <Star p={held(mp, mr, S.mia)} rotY={mr} t={t} s={0.5} light={0.22} />
      <Blocky
        look={CAST.sam}
        pos={sp}
        rotY={babies ? -0.2 : -0.55}
        scale={S.sam}
        pose={babies ? {...idle(t), bob: Math.abs(Math.sin(t * 9)) * 0.06, armL: [-0.2, 0, -1.3], armR: [-0.2, 0, 1.3], headTilt: 0.12} : {...laugh(t), armL: [-1.5, 0.1, 0.1], armR: [-0.7, 0, -0.5]}}
        expr={babies ? 'smug' : 'laugh'}
      />
    </>
  ));
};

// ---------------------------------------------------------------- 4. the lamps go out. One... by one... by one.
const lamps = (t: number): Shot => {
  const cam = camMix(aim([0, 5.6, 15.5], [0, 0, -16], 1120), aim([0, 5.0, 14.0], [0, 0, -16], 1130), smooth(t / 3.8));
  const off = [1.42, 2.24, 3.1];
  const pw = (i: number) => (t < off[i] - 0.35 ? 1 : t < off[i] ? (Math.sin(t * 60) > 0 ? 1 : 0.35) : 0);
  const faces: [number, number, number, number, number, number][] = [
    // from, to, x, y, r, grin
    [off[0] + 0.12, off[1] - 0.1, 700, 560, 95, 0],
    [off[1] + 0.12, off[2] - 0.1, 400, 560, 185, 0.7],
    [off[2] + 0.1, 9, 560, 610, 375, 1],
  ];
  return set(cam, [0, 0, -2], (
    <>
      {faces.map(([a, b, x, y, r, gr], i) =>
        t > a && t < b ? (
          <Dark key={i} cam={cam} x={x} y={y} r={r * (i === 2 ? kf(t, [[a, 0.85], [a + 0.15, 1.04], [a + 0.9, 1.1]]) : 1)} dist={i === 2 ? 19 : 60} eyes={clamp((t - a) / 0.14) * (t > b - 0.12 ? clamp((b - t) / 0.12) : 1)} lx={0} ly={-0.5} grin={gr} open={i === 2 ? kf(t, [[a, 0.5], [a + 0.5, 0.1]]) : 0} haze={i === 2 ? 0.8 : 0.5} />
        ) : null,
      )}
      <Lamp at={[4.4, 0, -33]} r={4.2} power={pw(0)} side={1} far />
      <Lamp at={[-3.8, 0, -21]} r={4.2} power={pw(1)} side={-1} far />
      <Lamp at={[3.1, 0, -10]} r={3.8} power={pw(2)} side={1} far />
      <Swings p={[-4.2, 0, -22]} t={t} rotY={0.2} />
      <Slide p={[3.2, 0, -10.6]} rotY={-0.5} />
      <Lamp at={[0, 0, 2.5]} r={3.0} power={flick(t, [3.15])} front={0.35} cone={false} h={14} />
      <Blocky look={CAST.leo} pos={[-0.95, 0, 3.0]} rotY={PI - 0.1} scale={S.leo} pose={{...shiver(t, 1), armL: [0, 0, -0.1 - 0.2 * clamp(t - 3)], lean: t > 3.15 ? -0.12 : 0}} expr="scared" />
      <Blocky look={CAST.zoe} pos={[1.0, 0, 3.2]} rotY={PI + 0.1} scale={S.zoe} pose={{...shiver(t, 2), lean: t > 3.15 ? -0.12 : 0}} expr="scared" />
    </>
  ));
};

// ---------------------------------------------------------------- 5. everyone runs to the last light... except Sam
const SAM: V3 = [0, 0, -40]; // Sam's lamp, far from the others
const run = (t: number): Shot => {
  const cut = 1.74;
  if (t < cut) {
    const cam = camMix(aim([0.4, 2.0, 12.6], [0, 0, 0], 1800), aim([0.2, 1.9, 11.8], [0, 0, 0], 1840), smooth(t / cut));
    const kid = (k: 'leo' | 'zoe' | 'mia', to: V3, from: V3, t0: number, dur: number) => {
      const a = clamp((t - t0) / dur);
      const p = mix3(from, to, a < 1 ? a : 1);
      const ry = faceTo(from, to);
      const run1 = a < 1;
      return (
        <>
          <Blocky look={CAST[k]} pos={p} rotY={run1 ? ry : ry * 0.4} scale={S[k]} pose={{...(run1 ? runPose(t, 6, S[k]) : shiver(t, t0 * 9)), ...(k === 'mia' ? (run1 ? holdWalk(t, 6, S.mia, 1.3) : holdPose) : run1 ? {} : {armL: [-0.7, 0, 0.3], armR: [-0.7, 0, -0.3]})}} expr={run1 ? 'shock' : 'scared'} />
          {k === 'mia' && <Star p={held(p, run1 ? ry : ry * 0.4, S.mia)} rotY={ry} t={t} s={0.44} light={0.3} />}
        </>
      );
    };
    return set(cam, [0, 0, 0], (
      <>
        <Dark cam={cam} x={540} y={620} r={kf(t, [[0, 260], [1.0, 360], [1.7, 345]])} dist={24} open={kf(t, [[0, 0.8], [1.0, 0.9], [1.15, 0]])} ly={-0.8} lx={Math.sin(t * 5) * 0.3} />
        <Lamp at={[0, 0, 0]} r={3.1} power={1} h={14} cone={false} front={1.2} />
        {kid('leo', [-1.6, 0, 0.0], [-2.6, 0, -8.5], -0.35, 1.3)}
        {kid('zoe', [1.6, 0, -0.1], [2.6, 0, -9.5], -0.3, 1.4)}
        {kid('mia', [0, 0, 0.7], [0.3, 0, -8.8], -0.1, 1.25)}
      </>
    ));
  }
  const u = t - cut;
  const cam = camMix(aim(add(SAM, [0, 2.8, 16.6]), SAM, 1740), aim(add(SAM, [0, 2.6, 15.4]), SAM, 1770), smooth(u / 1.1));
  return set(cam, SAM, (
    <>
      <Dark cam={cam} x={540} y={490} r={kf(u, [[0, 300], [1.1, 345]])} dist={27} eyes={kf(u, [[0, 0.2], [0.25, 1]])} ly={-0.9} open={0} />
      <Lamp at={SAM} r={2.5} power={flick(u, [0.35, 0.8])} h={6.4} front={1.3} />
      <Blocky look={CAST.sam} pos={add(SAM, [0, 0, 0.2])} rotY={0} scale={S.sam} pose={{...shiver(t, 5), armL: [-0.8, 0, 0.3], armR: [-0.8, 0, -0.3], headTurn: Math.sin(u * 5) * 0.4}} expr="scared" />
    </>
  ));
};

// ---------------------------------------------------------------- 6. his lamp is dying, the dark is getting closer
const dying = (t: number): Shot => {
  const cam = camMix(aim(add(SAM, [0, 2.6, 13.0]), SAM, 1780), aim(add(SAM, [0, 2.4, 11.4]), SAM, 1830), smooth(t / 2.9));
  const r = kf(t, [[0, 2.5], [0.6, 2.3], [0.75, 1.95], [1.5, 1.85], [1.65, 1.5], [2.3, 1.45], [2.45, 1.15]]);
  const pw = flick(t, [0.1, 0.62, 1.52, 2.32], kf(t, [[0, 0.95], [2.9, 0.62]]));
  const hx = r + 0.72;
  return set(cam, SAM, (
    <>
      <Dark cam={cam} x={540} y={kf(t, [[0, 590], [2.9, 575]])} r={kf(t, [[0, 340], [2.9, 470]])} dist={20} ly={-0.9} lx={Math.sin(t * 3) * 0.25} open={kf(t, [[2.1, 0], [2.6, 0.55]])} />
      <Lamp at={SAM} r={r} power={pw} front={1.9} h={14} cone={false} />
      <Hand p={add(SAM, [-hx, 0.1, 0.5])} rotY={PI / 2 + 0.1} s={0.72} t={t} curl={0.35} />
      <Hand p={add(SAM, [hx, 0.1, 0.5])} rotY={-PI / 2 - 0.1} s={0.72} t={t + 0.6} curl={0.35} flip />
      <Blocky look={CAST.sam} pos={add(SAM, [0, 0, 0.1])} rotY={Math.sin(t * 2.2) * 0.3} scale={S.sam} pose={{...shiver(t, 5), armL: [-1.0, 0, 0.45], armR: [-1.0, 0, -0.45], headTurn: Math.sin(t * 2.2) * 0.5}} expr="scared" />
    </>
  ));
};

// ---------------------------------------------------------------- 7. Mia walks into the dark with her tiny light
const walk = (t: number): Shot => {
  const z = mix(-14, -8.6, t / 2.73);
  const mp: V3 = [0, 0, z];
  const cam = camMix(aim([0.6, 1.9, z + 11.2], [0, 1.75, z], 1010), aim([-0.3, 1.8, z + 9.6], [0, 1.75, z], 1010), smooth(t / 2.7));
  const look = t > 1.5;
  const e = (i: number) => clamp((t - 0.15 - i * 0.17) / 0.15) * (Math.sin(t * 3 + i * 2) > -0.93 ? 1 : 0.1);
  const spots: V3[] = [[-2.6, 4.6, -5], [2.8, 3.9, -5], [-3.1, 1.5, -5], [3.2, 1.1, -6], [-1.7, 6.6, -7], [1.6, 6.2, -7], [0.3, 7.9, -8], [-3.6, 7.6, -9], [3.9, 7.7, -9]];
  return set(cam, mp, (
    <>
      {spots.map((s, i) => (
        <Eyes key={i} p={add(mp, s)} s={1.7 + (i % 3) * 0.35} k={look ? clamp(1 - (t - 1.5) / 0.1) * e(i) : e(i)} />
      ))}
      {look && <Dark cam={cam} x={540} y={510} r={kf(t, [[1.5, 330], [1.7, 400], [2.7, 420]])} dist={19} eyes={clamp((t - 1.5) / 0.12)} ly={-0.9} open={kf(t, [[1.6, 0.4], [2.0, 0]])} />}
      <Hand p={add(mp, [kf(t, [[0, -5], [0.9, -2.9], [1.3, -2.75], [1.45, -3.6]]), 0.1, 0.6])} rotY={PI / 2 + 0.1} s={0.75} t={t} curl={0.3} />
      <Hand p={add(mp, [kf(t, [[0.6, 5], [1.5, 2.9], [1.9, 2.75], [2.05, 3.6]]), 0.1, 0.4])} rotY={-PI / 2 - 0.1} s={0.75} t={t} curl={0.3} flip />
      <Blocky look={CAST.mia} pos={mp} rotY={0} scale={S.mia} pose={{...holdWalk(t, 2.2, S.mia, 0.75), headTurn: Math.sin(t * 2.6) * 0.3}} expr={t < 1.5 ? 'scared' : 'mean'} />
      <Star p={held(mp, 0, S.mia)} t={t} s={0.46} bubble={2.05} ground={mp} />
    </>
  ));
};

// ---------------------------------------------------------------- 8. but it's only big enough for one
const M8: V3 = add(SAM, [-1.0, 0, 0.2]);
const S8: V3 = add(SAM, [1.3, 0, 0.0]);
const one = (t: number): Shot => {
  const cam = camMix(aim(add(SAM, [0, 3.6, 12.2]), add(SAM, [0, 1.75, 0]), 1040), aim(add(SAM, [0.2, 3.4, 11.2]), add(SAM, [0.1, 1.75, 0]), 1040), smooth(t / 1.8));
  const lampOn = t < 0.12 ? 0.6 : t < 0.2 ? 0.2 : t < 0.26 ? 0.5 : 0;
  const touch = 1.05;
  const hx = kf(t, [[0.15, 6.5], [touch, 3.05], [touch + 0.1, 2.95]]);
  const fl = t > touch ? Math.sin(clamp((t - touch) / 0.3) * PI) * 0.25 : 0;
  return set(cam, SAM, (
    <>
      <Dark cam={cam} x={600} y={470} r={360} dist={21} eyes={kf(t, [[0.2, 0.3], [0.4, 1]])} lx={0.5} ly={-0.9} />
      <Lamp at={SAM} r={1.15} power={lampOn} />
      <Hand p={add(SAM, [hx, 0.1, 0.5])} rotY={-PI / 2 - 0.05} s={0.78} t={t} curl={0.25} flip />
      <Blocky look={CAST.mia} pos={M8} rotY={0.25} scale={S.mia} pose={{...shiver(t, 2), ...holdPose, headTurn: kf(t, [[0.5, 0], [0.8, 0.55]])}} expr={t < 0.9 ? 'scared' : 'sad'} />
      <Star p={held(M8, 0.25, S.mia)} rotY={0.2} t={t} s={0.46} bubble={2.05} ground={add(M8, [0.1, 0, 0])} light={1.1} />
      <Blocky look={CAST.sam} pos={add(S8, [-fl, fl * 0.6, 0])} rotY={-0.3} scale={S.sam} pose={{...shiver(t, 5), armL: [-1.1, 0, 0.2], armR: [-0.6, 0, -0.3], headTurn: t > touch ? 0.7 : 0}} expr="scared" />
    </>
  ));
};

// ---------------------------------------------------------------- 9. she gives it to Sam... and the dark takes Mia
const gives = (t: number): Shot => {
  const cam = camMix(aim(add(SAM, [0.1, 3.2, 10.8]), add(SAM, [0, 1.75, 0]), 1040), aim(add(SAM, [0, 3.1, 11.6]), add(SAM, [0, 1.75, 0]), 1040), smooth((t - 1.2) / 1.2));
  const h = smooth((t - 0.25) / 0.6);
  const sr = -0.25;
  const hm = held(M8, 0.6, S.mia);
  const srot = kf(t, [[0, -0.5], [0.9, sr], [2.2, sr], [2.7, -0.75]]);
  const hs = held(S8, t < 0.9 ? sr : srot, S.sam);
  const starP = add(mix3(hm, hs, h), [0, Math.sin(h * PI) * 0.25, Math.sin(h * PI) * 0.3]);
  const g = mix3(add(M8, [0.1, 0, 0]), S8, h);
  const close = smooth((t - 1.75) / 0.6);
  const gone = 2.42;
  const back = smooth((t - 2.0) / 0.5);
  const mp = add(M8, [-0.15 * h, 0, -1.6 * back]);
  return set(cam, SAM, (
    <>
      <Dark cam={cam} x={kf(t, [[1.4, 470], [2.4, 400], [3.2, 470]])} y={kf(t, [[1.3, 520], [2.2, 590], [3.3, 500]])} r={kf(t, [[0, 340], [1.5, 350], [2.25, 450], [2.6, 430], [3.5, 330]])} dist={20} eyes={t < 2.6 ? 1 : kf(t, [[2.6, 1], [2.8, 0.35], [3.2, 0.35], [3.4, 0]])} lx={t < 1.3 ? 0.3 : -0.4} ly={-0.8} open={kf(t, [[1.55, 0], [1.9, 0.35], [2.4, 0.35], [2.55, 0]])} haze={0.75} />
      {t < gone && (
        <Blocky
          look={CAST.mia}
          pos={mp}
          rotY={kf(t, [[0, 0.6], [1.0, 0.6], [1.5, 0.25]])}
          scale={S.mia}
          pose={
            t < 0.95
              ? {...idle(t), armL: [-1.35, 0, 0.1], armR: [-1.35, 0, -0.1]}
              : {...idle(t), armL: [-0.2 - back * 0.9, 0, -0.15], armR: [-0.2 - back * 0.9, 0, 0.15 + (t < 1.6 ? 0 : 0)], headTurn: kf(t, [[1.0, 0.1], [1.5, 0.35]])}
          }
          expr={t < 0.25 ? 'sad' : t < 1.75 ? 'smile' : 'sad'}
        />
      )}
      <Smoke p={mp} k={close} out={smooth((t - gone) / 0.55)} t={t} />
      <Hand p={add(M8, [kf(t, [[1.4, -5.5], [2.1, -2.3], [gone, -1.9], [3.0, -6]]), kf(t, [[1.6, 0.1], [2.1, 1.2], [gone, 0.6]]), 0.9])} rotY={PI / 2 + 0.05} s={0.85} t={t} curl={kf(t, [[1.8, 0.2], [2.3, 0.75]])} />
      <Star p={starP} rotY={t < 0.9 ? sr * h + 0.3 * (1 - h) : srot} t={t} s={0.46} bubble={2.05} ground={g} light={1.1} />
      {t < 1.9 && t > 1.2 && <pointLight position={add(M8, [0.4, 3.2, 3])} color="#b98cff" intensity={14} distance={6} decay={2} />}
      <Blocky
        look={CAST.sam}
        pos={S8}
        rotY={srot}
        scale={S.sam}
        pose={{...shiver(t, 5), armL: [-1.05, 0, 0.68 * h + 0.1], armR: [-1.05, 0, -0.68 * h - 0.1], headTurn: kf(t, [[1.6, 0], [2.0, -0.5]]), headNod: t > 2.8 ? 0.12 : 0}}
        expr={t < 0.8 ? 'shock' : t < 2.7 ? 'shock' : 'sad'}
      />
    </>
  ));
};

// ---------------------------------------------------------------- 10. now every night, Sam leaves it on for her
const B0: V3 = [0, 0, -70];
const STAR10: V3 = add(B0, [1.15, 1.62, 0.05]);
const now = (t: number): Shot => {
  const cam = camMix(aim(add(B0, [1.4, 2.3, 10.4]), add(B0, [0, 1.9, 0]), 1020), aim(add(B0, [0.9, 2.2, 9.2]), add(B0, [0, 1.9, 0]), 1020), smooth(t / 2.4));
  const put = smooth((t - 0.35) / 0.5);
  const sp: V3 = add(B0, [-0.9, 0, -0.1]);
  return set(cam, B0, (
    <>
      <Bench p={B0} />
      <Swings p={add(B0, [-3.2, 0, -8])} t={t * 0.5} rotY={0.3} />
      <Star p={add(mix3(add(STAR10, [-0.35, 0.7, 0.5]), STAR10, put), [0, 0, 0])} rotY={0} t={t} s={0.5} bubble={2.5} ground={add(B0, [0.2, 0, 0])} light={1.7} />
      {/* Sam sits on the bench next to the star, waiting */}
      <Blocky
        look={CAST.sam}
        pos={[sp[0], 1.12 - 1.2, sp[2] + 0.15]}
        rotY={0.25}
        scale={S.sam}
        pose={{legL: -1.5, legR: -1.5, bob: Math.sin(t * 2) * 0.03, armL: [-0.5, 0, 0.1], armR: put < 1 ? [-1.3, 0, 0.5] : [-0.3, 0, 0.1], headTurn: kf(t, [[0.8, 0.45], [1.5, -0.35]]), headNod: kf(t, [[0.8, 0.25], [1.5, -0.1]])}}
        expr="sad"
      />
    </>
  ));
};

// ---------------------------------------------------------------- 11. and someone in the dark... turns it off
const miaDark: Look = {key: 'miadark', skin: '#3a3566', top: 'dress', c1: '#3d3260', c2: '#4a2050', bottom: 'skirt', socks: '#3a3058', shoes: '#241a3c', hair: 'ponytail', hairColor: '#4a4270', accent: '#5a2a60', glowEyes: '#9ffff2', lashes: true};
const end = (t: number): Shot => {
  const off = 2.1;
  const star11: V3 = add(B0, [0, 1.62, 0]);
  const cam = camMix(aim(add(B0, [0, 2.3, 8.6]), star11, 1395), aim(add(B0, [0, 2.2, 7.7]), star11, 1420), smooth(t / 2.1));
  const on = t < off;
  const come = smooth((t - 0.35) / 1.1);
  const sc = 0.78;
  const mp: V3 = add(B0, [0, 0, mix(-8.5, -1.45, come)]);
  const reach = smooth((t - 1.45) / 0.6);
  const bye = t > 3.75;
  return set(cam, B0, (
    <>
      <Bench p={B0} />
      {t > 2.95 && !bye && <Dark cam={cam} x={540} y={510} r={455} dist={20} eyes={kf(t, [[2.95, 0], [3.2, 1]])} lx={0} ly={-0.5} grin={kf(t, [[3.2, 0], [3.4, 1]])} haze={0.55} />}
      {!bye && (
        <Blocky
          look={miaDark}
          pos={mp}
          rotY={0}
          scale={sc}
          pose={{...walkPose(t, 1.6, sc, come < 1 ? 0.5 * (1 - come) : 0), armR: [-0.98 * reach, 0, -0.62 * reach], armL: [0, 0, 0], headNod: reach * 0.1, headTilt: 0}}
          expr="smile"
        />
      )}
      <Star p={star11} t={t} s={0.5} power={on ? (t > off - 0.12 ? 1.25 : 1) : 0} light={0.8} />
      {!bye && t > 0.3 && [-0.17, 0.17].map((x) => <sprite key={x} material={eyeGlow} position={add(mp, [x, 4.86 * sc + (come < 1 ? 0.03 : 0), 0.7])} scale={[0.62, 0.62, 1]} />)}
      {on && <mesh geometry={G.disc} material={endPool} rotation-x={-PI / 2} position={add(B0, [0, 0.13, 0])} scale={[2.1, 2.1, 1]} />}
    </>
  ), {dark: on ? 1.08 : 1.3, black: bye ? 1 : 0});
};
const eyeGlow = addSprite(tealGlow, {opacity: 0.7});
const endPool = new THREE.MeshBasicMaterial({map: tealPool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.7});

export const SCENES: Record<string, (t: number) => Shot> = {hook, rule, tease, lamps, run, dying, walk, one, gives, now, end};
