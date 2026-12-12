import React from 'react';
import * as THREE from 'three';
import {Blocky, CAST, Expr, Look, Pose} from './Blocky';
import {clamp, kf, kf3, rng, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night'; // optional per-shot override of src/look.json
  focus: V3;
  node: React.ReactNode;
  dark?: number; // 0..1: every street lamp and window goes out, light dims
  black?: number; // 0..1: black frame over the picture (a blink)
  noMoon?: boolean; // hide the world's little moon (this story draws its own)
}

// 2026-12-12 "the full moon takes one kid": a moon with a face, a beam of moonlight that lifts kids up.
const PI = Math.PI;
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({
  walk: (t * speed * 2.3) / Math.max(0.5, scale),
  walkAmp: amp,
});
const runPose = (t: number, speed: number, scale: number): Pose => ({...walkPose(t, speed, scale, 1.3), lean: 0.16});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const laugh = (t: number, seed = 0): Pose => ({
  bob: Math.abs(Math.sin(t * 16 + seed)) * 0.16,
  headNod: -0.25 + Math.sin(t * 16 + seed) * 0.05,
  armL: [-0.55, 0, -0.35],
  armR: [-0.55, 0, 0.35],
});
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const faceTo = (a: V3, b: V3) => Math.atan2(b[0] - a[0], b[2] - a[2]);
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / len(a));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** sitting on the ground, knees up, hugging them (hiding) */
const hidePose = (t: number, seed = 0, k = 1): Pose => ({
  legL: -1.45 * k,
  legR: -1.35 * k,
  armL: [-1.0 * k, 0, -0.25 * k],
  armR: [-1.0 * k, 0, 0.25 * k],
  lean: 0.1 * k,
  bob: Math.sin(t * 22 + seed) * 0.012 * k,
  headTilt: Math.sin(t * 19 + seed) * 0.02,
});
const sitY = (s: number, k = 1) => -1.62 * s * k;
/** floating, arms and legs drifting */
const floatPose = (t: number, panic = 1): Pose => ({
  armL: [-0.4 + Math.sin(t * 7) * 0.5 * panic, 0, -0.9 - Math.sin(t * 5) * 0.25 * panic],
  armR: [-0.4 - Math.sin(t * 7 + 1) * 0.5 * panic, 0, 0.9 + Math.sin(t * 5 + 1) * 0.25 * panic],
  legL: Math.sin(t * 6) * 0.35 * panic + 0.1,
  legR: -Math.sin(t * 6) * 0.35 * panic + 0.1,
  bob: Math.sin(t * 2.4) * 0.05,
});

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

// ---------------------------------------------------------------- the moon with a face
interface MoonState {
  eyes: number; // 0 closed .. 1 open
  lx: number; // pupils: -1 left .. 1 right (screen)
  ly: number; // -1 down .. 1 up
  grin: number; // 0 small calm smile .. 1 wide creepy grin
}
const moonCache = new Map<string, THREE.SpriteMaterial>();
const q = (x: number, n = 10) => Math.round(x * n) / n;
const moonMat = (s: MoonState) => {
  const st = {eyes: q(clamp(s.eyes), 12), lx: q(s.lx, 5), ly: q(s.ly, 5), grin: q(clamp(s.grin), 6)};
  const key = `${st.eyes}|${st.lx}|${st.ly}|${st.grin}`;
  let m = moonCache.get(key);
  if (m) return m;
  const tex = canvasTex(512, 512, (g) => {
    const R = 236;
    g.translate(256, 256);
    // disc
    const gr = g.createRadialGradient(-50, -60, 20, 0, 0, R);
    gr.addColorStop(0, '#fffbe8');
    gr.addColorStop(0.7, '#f1ead0');
    gr.addColorStop(1, '#d9d2b8');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, R, 0, PI * 2);
    g.fill();
    // craters
    g.fillStyle = 'rgba(170,165,140,0.35)';
    const r = rng(77);
    [[-150, -120, 26], [140, -150, 18], [170, 60, 30], [-175, 70, 20], [-60, 175, 16], [95, 165, 22], [10, -190, 14], [-120, 150, 11]].forEach(([x, y, rr]) => {
      g.beginPath();
      g.arc(x, y, rr * (0.9 + r() * 0.2), 0, PI * 2);
      g.fill();
    });
    // eyes
    const EY = -45;
    [-88, 88].forEach((ex) => {
      const h = 64 * st.eyes;
      if (st.eyes < 0.08) {
        // closed: a sleepy curve
        g.strokeStyle = '#2a2b40';
        g.lineWidth = 13;
        g.lineCap = 'round';
        g.beginPath();
        g.arc(ex, EY - 18, 46, 0.25 * PI, 0.75 * PI);
        g.stroke();
        return;
      }
      g.save();
      g.beginPath();
      g.ellipse(ex, EY, 56, Math.max(6, h), 0, 0, PI * 2);
      g.fillStyle = '#12142a';
      g.fill();
      g.clip();
      // glowing pupil
      const px = ex + st.lx * 22;
      const py = EY - st.ly * 20;
      const pg = g.createRadialGradient(px, py, 0, px, py, 44);
      pg.addColorStop(0, 'rgba(235,255,255,1)');
      pg.addColorStop(0.35, 'rgba(120,230,255,1)');
      pg.addColorStop(0.7, 'rgba(40,150,255,0.55)');
      pg.addColorStop(1, 'rgba(20,80,200,0)');
      g.fillStyle = pg;
      g.fillRect(ex - 70, EY - 70, 140, 140);
      g.restore();
      // heavy brow line: angry/creepy when wide open
      g.strokeStyle = '#2a2b40';
      g.lineWidth = 11;
      g.lineCap = 'round';
      g.beginPath();
      const sd = ex < 0 ? -1 : 1;
      g.moveTo(ex - sd * 58, EY - 62 - 6 * st.eyes);
      g.lineTo(ex + sd * 50, EY - 50 - 22 * st.eyes);
      g.stroke();
    });
    // mouth
    const w = 70 + 110 * st.grin;
    const my = 95;
    g.fillStyle = '#1a1b2e';
    g.beginPath();
    g.moveTo(-w, my - 30 * st.grin);
    g.quadraticCurveTo(0, my + 40 + 60 * st.grin, w, my - 30 * st.grin);
    g.quadraticCurveTo(0, my + 12 + 20 * st.grin, -w, my - 30 * st.grin);
    g.fill();
    if (st.grin > 0.4) {
      // little square teeth along the top edge
      g.fillStyle = '#f4efd8';
      const n = 7;
      for (let i = 0; i < n; i++) {
        const x = -w * 0.72 + (i / (n - 1)) * w * 1.44;
        const k = x / w;
        const yTop = my - 30 * st.grin + (12 + 20 * st.grin + 30 * st.grin) * (1 - k * k) * 0.5;
        g.fillRect(x - 9, yTop - 2, 18, 16 * st.grin);
      }
    }
  });
  m = new THREE.SpriteMaterial({map: tex, transparent: true, depthWrite: false, fog: false});
  moonCache.set(key, m);
  return m;
};
const haloMat = new THREE.SpriteMaterial({map: softTex('190,215,255'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, opacity: 0.55});
const Moon: React.FC<{pos: V3; size: number} & MoonState> = ({pos, size, ...st}) => (
  <>
    <sprite material={haloMat} position={pos} scale={[size * 2.3, size * 2.3, 1]} />
    <sprite material={moonMat(st)} position={pos} scale={[size, size, 1]} />
  </>
);

/** where to put the moon so it shows at screen pixel (x, y) with radius r px (1080x1920, fov 50) */
const F_PX = 960 / Math.tan((25 * PI) / 180);
const moonFor = (cam: {pos: V3; look: V3}, x: number, y: number, r: number, dist = 95) => {
  const tgt: V3 = [cam.look[0], cam.look[1] + 0.4, cam.look[2]];
  const f = norm(sub(tgt, cam.pos));
  const right = norm(cross(f, [0, 1, 0]));
  const up = cross(right, f);
  const d = norm(addv(addv(f, mul(right, (x - 540) / F_PX)), mul(up, (960 - y) / F_PX)));
  return {pos: addv(cam.pos, mul(d, dist)), size: ((2 * r) / F_PX) * dist * 1.02};
};

// ---------------------------------------------------------------- the moonbeam
const beamTex = canvasTex(4, 256, (g) => {
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.55, 'rgba(255,255,255,0.35)');
  gr.addColorStop(0.92, 'rgba(255,255,255,0.9)');
  gr.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
});
const BEAM_OP = [0.1, 0.13, 0.2];
const beamMats = BEAM_OP.map(
  (o) => new THREE.MeshBasicMaterial({map: beamTex, color: '#bcdcff', transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false}),
);
const BEAM_LEN = 80;
const beamGeos = [1, 0.72, 0.42].map((k) => new THREE.CylinderGeometry(k * 2.6, k, BEAM_LEN, 40, 1, true).translate(0, BEAM_LEN / 2, 0));
const spotTex = softTex('200,225,255');
const spotMat = new THREE.MeshBasicMaterial({map: spotTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.85});
const moteMat = new THREE.SpriteMaterial({map: softTex('220,240,255', 64), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false});
const UP = new THREE.Vector3(0, 1, 0);
const Beam: React.FC<{at: V3; moon: V3; r?: number; power?: number; t: number; motes?: boolean}> = ({at, moon, r = 1.6, power = 1, t, motes = true}) => {
  if (power <= 0.01) return null;
  const dir = norm(sub(moon, at));
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...dir));
  beamMats.forEach((m, i) => (m.opacity = BEAM_OP[i] * power));
  spotMat.opacity = 0.85 * power;
  const rr = rng(31);
  return (
    <>
      <group position={at} quaternion={quat} scale={[r, 1, r]}>
        {beamGeos.map((g, i) => (
          <mesh key={i} geometry={g} material={beamMats[i]} />
        ))}
      </group>
      <mesh position={[at[0], 0.09, at[2]]} rotation-x={-PI / 2} material={spotMat} scale={[r * 3.4, r * 3.4, 1]}>
        <planeGeometry args={[1, 1]} />
      </mesh>
      <pointLight position={[at[0] + dir[0] * 4, at[1] + 4, at[2] + dir[2] * 4]} color="#cfe3ff" intensity={60 * power} distance={13} decay={2} />
      {motes &&
        Array.from({length: 26}, (_, i) => {
          const sp = 1.2 + rr() * 1.4;
          const h = (((rr() * 9 + t * sp) % 9) + 9) % 9;
          const a = rr() * PI * 2;
          const rad = rr() * r * 0.9;
          const p = addv(at, addv(mul(dir, h), [Math.cos(a) * rad, 0, Math.sin(a) * rad]));
          const s = (0.08 + rr() * 0.12) * power * (1 - h / 10);
          return <sprite key={i} material={moteMat} position={p} scale={[s, s, 1]} />;
        })}
    </>
  );
};
/** a quick flash where someone is taken */
const flashMat = new THREE.SpriteMaterial({map: softTex('230,245,255'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false});
const Flash: React.FC<{t: number; te: number; at: V3; s?: number}> = ({t, te, at, s = 1}) => {
  const dt = t - te;
  if (dt < 0 || dt > 0.6) return null;
  return <sprite material={flashMat} position={at} scale={[s * (2 + dt * 6), s * (2 + dt * 6), 1]} />;
};

// ---------------------------------------------------------------- places (the park by the lunch stand: LUNCH = [12, 0, 46])
const S_MIA = 0.6;
const S_BEN = 0.6;
const S_ZOE = 0.56;
const S_SAM = 0.62;
const S_LEO = 0.58;
const S_NEW = 0.6;
const WALL = 40.25; // sitting against the front of the lunch stand (front face z = 39.3)
const HIDE: Record<string, V3> = {zoe: [9.3, 0, WALL], sam: [10.5, 0, WALL], ben: [12.0, 0, WALL], leo: [14.0, 0, WALL], newkid: [15.1, 0, WALL]};
const M0: V3 = [14.6, 0, 44.6]; // Mia, in the open grass
const MLAND: V3 = [17.6, 0, 46.0]; // where Mia lands after Ben pushes her out
const benMoon: Look = {key: 'benmoon', skin: '#191b2b', top: 'bolt', c1: '#1d1830', c2: '#2c2838', bottom: 'darkjeans', shoes: '#14141c', hair: 'spiky', hairColor: '#1c1520', glowEyes: '#c8f2ff'};

const kid = (k: string, s: number, t: number, seed: number, ex: Expr = 'scared', extra: Pose = {}) => (
  <Blocky look={(CAST as any)[k]} pos={[HIDE[k][0], sitY(s), HIDE[k][2]]} rotY={0} scale={s} pose={{...hidePose(t, seed), ...extra}} expr={ex} />
);

// ---------- 1. hook: the moon opens its glowing eyes, its beam sweeps the park, kids run ----------
const hook = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [21.5, 1.3, 46.2]], [3.4, [21.0, 1.35, 46.0]]]), look: [4.0, 6.2, 45.2] as V3};
  const m = moonFor(cam, 540, 730, 265, 90);
  const sweep = kf(t, [[0, 0], [3.4, 1]], (x) => x);
  const at: V3 = [8.6, 0, mix(49.6, 41.5, sweep)];
  const run = (z0: V3, z1: V3, t0: number, sp: number, k: string, s: number, seed: number) => {
    const a = clamp((t - t0) / sp);
    const p = mix3(z0, z1, a);
    return (
      <Blocky
        look={(CAST as any)[k]}
        pos={a < 1 ? p : [z1[0], sitY(s), z1[2]]}
        rotY={a < 1 ? faceTo(z0, z1) : 0}
        scale={s}
        pose={a < 1 ? {...runPose(t, 5.2, s), headTurn: -1.1} : hidePose(t, seed)}
        expr="scared"
      />
    );
  };
  return {
    cam,
    focus: [14, 0, 44],
    noMoon: true,
    node: (
      <>
        <Moon {...m} eyes={kf(t, [[0, 0.45], [0.35, 1]])} lx={kf(t, [[0, -0.3], [3.4, 0.6]])} ly={-0.8} grin={kf(t, [[0, 0.55], [0.6, 1]])} />
        <Beam at={at} moon={m.pos} t={t} power={kf(t, [[0, 0.7], [0.4, 1]])} />
        {run([7.2, 0, 47.2], [7.0, 0, 37.0], 0, 3.0, 'zoe', S_ZOE, 1)}
        {run([6.2, 0, 48.6], [6.0, 0, 37.0], 0, 3.2, 'sam', S_SAM, 2)}
      </>
    ),
  };
};

// ---------- 2. when its eyes open, everyone hides (they dive against the lunch stand; Ben is already there) ----------
const hide = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [12.9, 2.6, 51.0]], [2.3, [12.8, 2.55, 50.3]]]), look: [12.4, 1.0, 40.5] as V3};
  const m = moonFor(cam, 300, -700, 300, 90); // off screen, up and behind the stand
  const at: V3 = [mix(16.8, 8.2, clamp(t / 2.3)), 0, 44.3];
  const dive = (k: string, s: number, from: V3, t0: number, seed: number) => {
    const a = clamp((t - t0) / 0.55);
    if (a >= 1) return kid(k, s, t, seed);
    const to: V3 = [HIDE[k][0], sitY(s, a), HIDE[k][2]];
    return <Blocky look={(CAST as any)[k]} pos={mix3(from, to, a)} rotY={mix(faceTo(from, HIDE[k]), 0, a)} scale={s} pose={a < 0.6 ? runPose(t, 5, s) : hidePose(t, seed, (a - 0.6) / 0.4)} expr="scared" />;
  };
  return {
    cam,
    focus: [13, 0, 42],
    noMoon: true,
    node: (
      <>
        <Beam at={at} moon={m.pos} t={t} />
        {kid('ben', S_BEN, t, 3)}
        {dive('zoe', S_ZOE, [9.6, 0, 45.5], 0.0, 1)}
        {dive('sam', S_SAM, [11.0, 0, 46.5], 0.25, 2)}
        {dive('leo', S_LEO, [14.6, 0, 46.0], 0.45, 4)}
        {dive('newkid', S_NEW, [16.0, 0, 45.0], 0.7, 5)}
      </>
    ),
  };
};

// ---------- 3. Mia laughed at Ben for hiding. "It's just a story!" ----------
const laughS = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [14.5, 2.6, 52.0]], [3.1, [14.4, 2.55, 51.2]]]), look: [13.6, 1.6, 41.0] as V3};
  const story = t > 1.65;
  return {
    cam,
    focus: [13, 0, 42],
    noMoon: true,
    node: (
      <>
        {kid('ben', S_BEN, t, 3, 'scared', {headNod: -0.15})}
        {kid('zoe', S_ZOE, t, 1)}
        {kid('sam', S_SAM, t, 2)}
        {kid('leo', S_LEO, t, 4)}
        {kid('newkid', S_NEW, t, 5)}
        <Blocky
          look={CAST.mia}
          pos={M0}
          rotY={story ? faceTo(M0, cam.pos) - 0.25 : faceTo(M0, cam.pos) - 0.95}
          scale={S_MIA}
          pose={story ? {...idle(t), armL: [0, 0, -1.2], armR: [0, 0, 1.2], bob: Math.abs(Math.sin(t * 9)) * 0.05} : {...laugh(t), armR: [-1.5, 0, 0.1], headTurn: 0.55}}
          expr={story ? 'smug' : 'laugh'}
        />
      </>
    ),
  };
};

// ---------- 4. then the light found her ----------
const found = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [15.5, 1.7, 53.4]], [2.0, [15.4, 1.7, 52.6]]]), look: [14.6, 2.2, 44.0] as V3};
  const m = moonFor(cam, 540, 340, 175, 90);
  const hit = 0.55;
  const at: V3 = t < hit ? [mix(9.5, M0[0], clamp(t / hit) ** 2), 0, mix(43.0, M0[2], clamp(t / hit))] : M0;
  return {
    cam,
    focus: [13, 0, 44],
    noMoon: true,
    node: (
      <>
        <Moon {...m} eyes={1} lx={kf(t, [[0, -0.6], [hit, 0.3]])} ly={-1} grin={kf(t, [[hit, 0.6], [hit + 0.3, 1]])} />
        <Beam at={at} moon={m.pos} t={t} power={t < hit ? 0.75 : 1} r={t < hit ? 1.6 : 1.45} />
        <Blocky
          look={CAST.mia}
          pos={M0}
          rotY={faceTo(M0, cam.pos) - 0.15}
          scale={S_MIA}
          pose={t < hit ? {...idle(t), armL: [0, 0, -1.2], armR: [0, 0, 1.2]} : {...idle(t), armL: [-0.4, 0, -0.5], armR: [-0.4, 0, 0.5], headNod: -0.35}}
          expr={t < hit ? 'smug' : 'shock'}
        />
      </>
    ),
  };
};

// ---------- 5. Mia started floating up toward the moon ----------
const MIA_Y = 2.4;
const MIA_UP = (t: number) => kf(t, [[0, 0], [3.0, MIA_Y]], (x) => x * x * (3 - 2 * x));
const floatS = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [16.6, 1.2, 53.0]], [3.0, [16.4, 1.25, 52.4]]]), look: [14.6, kf(t, [[0, 2.5], [3.0, 3.6]]), 44.0] as V3};
  const m = moonFor(cam, 600, 300, 170, 90);
  const y = MIA_UP(t);
  return {
    cam,
    focus: [13, 0, 44],
    noMoon: true,
    node: (
      <>
        <Moon {...m} eyes={1} lx={0} ly={-1} grin={1} />
        <Beam at={M0} moon={m.pos} t={t} r={1.45} />
        <Blocky look={CAST.mia} pos={[M0[0], y, M0[2]]} rotY={faceTo(M0, cam.pos) + Math.sin(t * 1.5) * 0.25} scale={S_MIA} pose={floatPose(t)} expr="scared" />
      </>
    ),
  };
};

// ---------- 6. Ben could have stayed hidden ----------
const hidden = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [14.0, 1.45, 44.6]], [1.9, [13.7, 1.4, 44.0]]]), look: [12.0, 1.25, 40.3] as V3};
  return {
    cam,
    focus: [12, 0, 42],
    noMoon: true,
    node: (
      <>
        <pointLight position={[13.0, 3.6, 43.5]} color="#cfe3ff" intensity={22 + Math.sin(t * 9) * 4} distance={9} decay={2} />
        {kid('ben', S_BEN, t, 3, t < 1.2 ? 'scared' : 'sad', {headNod: -0.35, headTurn: 0.45})}
        {kid('sam', S_SAM, t, 2, 'scared', {headNod: -0.3, headTurn: 0.5})}
        {kid('leo', S_LEO, t, 4, 'scared', {headNod: -0.3, headTurn: -0.3})}
      </>
    ),
  };
};

// ---------- 7. instead, he jumped into the light and pushed her out ----------
const MIA_Y7 = MIA_Y;
const jump = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [28.4, 2.6, 46.6]], [3.3, [27.6, 2.6, 46.4]]]), look: [13.0, 2.6, 43.6] as V3};
  const m = moonFor(cam, 300, -500, 260, 90);
  // Ben: stands (0-0.3), runs (0.3-0.8), leaps (0.8-1.35), pushes (1.55-1.8), then floats
  const up = clamp(t / 0.3);
  const run = clamp((t - 0.3) / 0.5);
  const leap = clamp((t - 0.8) / 0.55);
  const groundB = mix3([HIDE.ben[0], 0, HIDE.ben[2]], [M0[0], 0, M0[2] - 1.6], run);
  const benPos: V3 =
    t < 0.3 ? [HIDE.ben[0], sitY(S_BEN, 1 - up), HIDE.ben[2]] : t < 0.8 ? groundB : mix3(groundB, [M0[0], 1.9, M0[2] - 1.0], leap * (2 - leap));
  const push = clamp((t - 1.55) / 0.25);
  const fly = clamp((t - 1.65) / 0.75);
  const miaPos: V3 = fly <= 0 ? [M0[0], MIA_Y7 + Math.sin(t * 2.4) * 0.05, M0[2]] : [mix(M0[0], MLAND[0], fly), mix(MIA_Y7, 0, fly * fly) + Math.sin(fly * PI) * 0.9, mix(M0[2], MLAND[2], fly)];
  const landed = fly >= 1;
  const benExpr: Expr = t < 0.3 ? 'sad' : t < 1.4 ? 'shock' : 'mean';
  return {
    cam,
    focus: [14, 0, 44],
    noMoon: true,
    node: (
      <>
        <Beam at={M0} moon={m.pos} t={t} r={1.45} />
        <Blocky
          look={CAST.ben}
          pos={benPos}
          rotY={t < 0.3 ? 0 : faceTo(HIDE.ben, M0) + 0.1}
          scale={S_BEN}
          pose={
            t < 0.3
              ? hidePose(t, 3, 1 - up)
              : t < 0.8
                ? runPose(t, 6, S_BEN)
                : {armL: [-2.4 + push * 0.9, 0, -0.25], armR: [-2.4 + push * 0.9, 0, 0.25], legL: -0.6 * (1 - leap * 0.5), legR: 0.3, lean: 0.25 - push * 0.15}
          }
          expr={benExpr}
        />
        <Blocky
          look={CAST.mia}
          pos={landed ? [MLAND[0], sitY(S_MIA), MLAND[2]] : miaPos}
          rotY={landed ? faceTo(MLAND, M0) : faceTo(M0, cam.pos) - 0.4 + fly * 1.5}
          scale={S_MIA}
          pose={landed ? {...hidePose(t, 7), armL: [-1.9, 0, -0.3], armR: [-0.4, 0, 0.5]} : fly > 0 ? {...floatPose(t, 1.4), roll: -0.6 * Math.sin(fly * PI)} : floatPose(t)}
          expr={fly > 0 ? 'shock' : 'scared'}
        />
      </>
    ),
  };
};

// ---------- 8. the moon only takes one ----------
const takes = (t: number): Shot => {
  const cam = {pos: kf3(t, [[0, [20.0, 1.2, 55.0]], [3.0, [19.8, 1.25, 54.5]]]), look: [14.6, 4.3, 42.5] as V3};
  const m = moonFor(cam, 470, 380, 190, 90);
  const dir = norm(sub(m.pos, M0));
  const gone = 2.25;
  const rise = kf(t, [[0, 2.0], [gone, 26]], (x) => x * x * x * 0.6 + x * 0.4);
  const benPos = addv(M0, mul(dir, rise));
  const k = clamp((t - 0.2) / 1.6);
  return {
    cam,
    focus: [15, 0, 45],
    noMoon: true,
    node: (
      <>
        <Moon {...m} eyes={t < gone + 0.15 ? 1 : kf(t, [[gone + 0.15, 1], [gone + 0.7, 0]])} lx={0} ly={-1} grin={1} />
        <Beam at={M0} moon={m.pos} t={t} r={1.45} power={t < gone ? 1 : kf(t, [[gone, 1], [gone + 0.35, 0]])} />
        <Flash t={t} te={gone} at={benPos} s={2.2} />
        {t < gone && (
          <Blocky look={CAST.ben} pos={benPos} rotY={faceTo(M0, cam.pos) + 0.3} scale={S_BEN} pose={{...floatPose(t, 0.25), armL: [-0.2, 0, -0.55], armR: [-0.2, 0, 0.55], headNod: 0.35 * (1 - k)}} expr={t < 0.9 ? 'smile' : 'sad'} />
        )}
        <Blocky
          look={CAST.mia}
          pos={[MLAND[0], sitY(S_MIA), MLAND[2]]}
          rotY={faceTo(MLAND, M0) + 0.2}
          scale={S_MIA}
          pose={{...hidePose(t, 7), armL: [-2.6, 0, -0.2], armR: [-0.5, 0, 0.5], headNod: -0.45}}
          expr="sad"
        />
      </>
    ),
  };
};

// ---------- 9. now every full moon, Mia waves at the moon... and someone waves back ----------
const wave = (t: number): Shot => {
  const cut = 2.45;
  if (t < cut) {
    const cam = {pos: kf3(t, [[0, [11.6, 1.3, 54.0]], [cut, [11.8, 1.35, 53.4]]]), look: [14.2, 2.7, 43.5] as V3};
    const m = moonFor(cam, 640, 430, 150, 90);
    return {
      cam,
      focus: [13, 0, 44],
      noMoon: true,
      node: (
        <>
          <Moon {...m} eyes={0} lx={0} ly={-1} grin={0.3} />
          <Blocky
            look={CAST.mia}
            pos={M0}
            rotY={faceTo(M0, cam.pos) + PI - 0.5}
            scale={S_MIA}
            pose={{...idle(t), headNod: -0.45, armR: [0, 0, 2.5 + Math.sin(t * 6) * 0.35]}}
            expr="sad"
          />
        </>
      ),
    };
  }
  const u = t - cut;
  const cam = {pos: [12.6, 1.6, 47.0] as V3, look: [9.0, 60.0, 8.0] as V3};
  const m = moonFor(cam, 540, kf(u, [[0, 650], [3.6, 625]]), kf(u, [[0, 385], [3.6, 410]]), 95);
  // tiny Ben standing on the lower right rim of the moon, a dark shape with glowing eyes, waving
  const feet = moonFor(cam, 770, kf(u, [[0, 965], [3.6, 950]]), 1, 30).pos;
  return {
    cam,
    focus: [12, 0, 40],
    noMoon: true,
    node: (
      <>
        <Moon {...m} eyes={kf(u, [[2.6, 0], [3.3, 0.55]])} lx={-0.6} ly={-0.6} grin={kf(u, [[0, 0.3], [3.2, 0.75]])} />
        <Blocky look={benMoon} pos={feet} rotY={faceTo(feet, cam.pos)} scale={0.72} pose={{...idle(u), armR: [0, 0, 2.5 + Math.sin(u * 5) * 0.4]}} expr="smile" />
      </>
    ),
  };
};

const RAW: Record<string, (t: number) => Shot> = {hook, hide, laugh: laughS, found, float: floatS, hidden, jump, takes, wave};
// the picnic table is hidden in every shot (open grass in front of the lunch stand)
export const SCENES: Record<string, (t: number) => Shot> = Object.fromEntries(
  Object.entries(RAW).map(([k, f]) => [k, (t: number) => ({...f(t), hideTable: true}) as Shot]),
);
