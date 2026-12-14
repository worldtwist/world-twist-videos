import React from 'react';
import * as THREE from 'three';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {Blocky, CAST, Expr, Look, Pose} from './Blocky';
import {clamp, easeOut, kf, kf3, rng, V3} from './util';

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

// 2026-12-14 "if the scarecrow finds you, you become the scarecrow": midnight hide-and-seek in a cornfield
// across the road (left side of town, x≈-12..-40, z≈12..50). A blocky scarecrow on a pole (burlap face drawn on a
// canvas: glowing green eyes, stitched grin), arms that cover its eyes, a head that turns, glowing count numbers,
// a green "found" ring under a kid, swirling straw that takes him. Max (the bully) saves the new kid.
const PI = Math.PI;
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({walk: (t * speed * 2.3) / Math.max(0.5, scale), walkAmp: amp});
const runPose = (t: number, speed: number, scale: number): Pose => ({...walkPose(t, speed, scale, 1.3), lean: 0.16});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const shake = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 24 + seed) * 0.015, headTilt: Math.sin(t * 19 + seed) * 0.03});
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const faceTo = (a: V3, b: V3) => Math.atan2(b[0] - a[0], b[2] - a[2]);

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
const burlapDraw = (g: CanvasRenderingContext2D, W: number, H: number) => {
  g.fillStyle = '#b39463';
  g.fillRect(0, 0, W, H);
  const r = rng(7);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(90,64,34,0.16)' : 'rgba(236,214,160,0.14)';
    if (r() < 0.5) g.fillRect(r() * W, r() * H, 2 + r() * 30, 2);
    else g.fillRect(r() * W, r() * H, 2, 2 + r() * 30);
  }
};
const burlapTex = canvasTex(256, 256, (g) => burlapDraw(g, 256, 256));

// ---------------------------------------------------------------- the scarecrow face (front of the sack head)
interface Face {
  eyes: number; // 0 dark holes .. 1 glowing
  lx: number; // pupils -1 left .. 1 right
  ly: number; // -1 down .. 1 up
  grin: number; // 0 stitched line .. 1 wide open jagged grin
}
const faceCache = new Map<string, THREE.MeshBasicMaterial>();
const q = (x: number, n = 10) => Math.round(x * n) / n;
const faceMat = (s: Face) => {
  const st = {eyes: q(clamp(s.eyes), 12), lx: q(s.lx, 5), ly: q(s.ly, 5), grin: q(clamp(s.grin), 8)};
  const key = `${st.eyes}|${st.lx}|${st.ly}|${st.grin}`;
  let mt = faceCache.get(key);
  if (mt) return mt;
  const tex = canvasTex(512, 512, (g) => {
    burlapDraw(g, 512, 512);
    // eyes: ragged triangular holes, glowing green inside
    const EY = 200;
    [-1, 1].forEach((sd) => {
      const ex = 256 + sd * 108;
      g.save();
      g.beginPath();
      g.moveTo(ex - 74, EY - 46 + (sd > 0 ? 10 : 0));
      g.lineTo(ex + 74, EY - 46 + (sd > 0 ? 0 : 10));
      g.lineTo(ex + sd * 8, EY + 62);
      g.closePath();
      g.fillStyle = '#120c06';
      g.fill();
      g.clip();
      if (st.eyes > 0.02) {
        const px = ex + st.lx * 22;
        const py = EY - 6 - st.ly * 14;
        const pg = g.createRadialGradient(px, py, 0, px, py, 62);
        pg.addColorStop(0, `rgba(240,255,210,${st.eyes})`);
        pg.addColorStop(0.3, `rgba(150,255,70,${st.eyes})`);
        pg.addColorStop(0.7, `rgba(60,200,30,${0.6 * st.eyes})`);
        pg.addColorStop(1, 'rgba(20,90,10,0)');
        g.fillStyle = pg;
        g.fillRect(ex - 90, EY - 90, 180, 180);
      }
      g.restore();
      // rough stitches around the eye
      g.strokeStyle = '#2a1d10';
      g.lineWidth = 7;
      for (let i = 0; i < 5; i++) {
        const a = -0.4 + i * 0.75;
        const cx = ex + Math.cos(a) * 70;
        const cy = EY + Math.sin(a) * 52;
        g.beginPath();
        g.moveTo(cx - 9, cy - 9);
        g.lineTo(cx + 9, cy + 9);
        g.stroke();
      }
    });
    // mouth: stitched line that opens into a jagged grin
    const my = 372;
    const w = 150 + 40 * st.grin;
    const open = 70 * st.grin;
    g.fillStyle = '#120c06';
    g.beginPath();
    g.moveTo(256 - w, my - 34 - 10 * st.grin);
    g.quadraticCurveTo(256, my + 40 + open, 256 + w, my - 34 - 10 * st.grin);
    g.quadraticCurveTo(256, my + 26 - open * 0.15, 256 - w, my - 34 - 10 * st.grin);
    g.fill();
    if (st.grin > 0.25) {
      const ig = g.createRadialGradient(256, my + 20, 0, 256, my + 20, w);
      ig.addColorStop(0, `rgba(120,255,60,${0.35 * st.grin * st.eyes})`);
      ig.addColorStop(1, 'rgba(60,160,20,0)');
      g.fillStyle = ig;
      g.fillRect(256 - w, my - 40, w * 2, 120);
      // jagged teeth of burlap
      g.fillStyle = '#b39463';
      const n = 9;
      for (let i = 0; i < n; i++) {
        const x = 256 - w * 0.82 + (i / (n - 1)) * w * 1.64;
        const k = (x - 256) / w;
        const yTop = my - 34 + (60 + open * 0.45) * (1 - k * k) * 0.5;
        g.beginPath();
        g.moveTo(x - 14, yTop - 6);
        g.lineTo(x + 14, yTop - 6);
        g.lineTo(x, yTop + 22 * st.grin);
        g.fill();
      }
    }
    // cross stitches over the mouth
    g.strokeStyle = '#2a1d10';
    g.lineWidth = 8;
    for (let i = 0; i < 9; i++) {
      const x = 256 - w * 0.9 + (i / 8) * w * 1.8;
      const k = (x - 256) / w;
      const y = my - 30 + (56 + open * 0.5) * (1 - k * k) * 0.5;
      g.beginPath();
      g.moveTo(x, y - 22);
      g.lineTo(x, y + 22);
      g.stroke();
    }
  });
  mt = new THREE.MeshBasicMaterial({map: tex, fog: false, toneMapped: false});
  faceCache.set(key, mt);
  return mt;
};

// ---------------------------------------------------------------- scarecrow
const SC: V3 = [-23, 0, 30]; // pole base
const HEAD_Y = 6.45;
const HEAD: V3 = [SC[0], HEAD_Y, SC[2]];
const SC_ROT = PI / 2; // faces +x (towards the road)
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 16);
const PLANE = new THREE.PlaneGeometry(1, 1);
const sm = (c: string, rough = 0.9) => new THREE.MeshStandardMaterial({color: c, roughness: rough});
const M = {
  wood: sm('#5b4026'),
  shirt: sm('#7d2f2a'),
  patch: sm('#3c5677'),
  rope: sm('#c9a45a'),
  pants: sm('#3d4f73'),
  straw: sm('#d9b45a', 0.8),
  hat: sm('#c9a557', 0.85),
  band: sm('#4a2c1a'),
  burlap: new THREE.MeshStandardMaterial({map: burlapTex, roughness: 0.95}),
  maxRed: sm('#d9302f', 0.7),
  maxBlack: sm('#1d1d1f', 0.7),
  maxHair: sm('#f0c043', 0.6),
  hay: sm('#d2ae55', 0.95),
  hayDark: sm('#a9853c', 0.95),
  lantern: new THREE.MeshStandardMaterial({color: '#ffd27a', emissive: '#ffb347', emissiveIntensity: 2.0}),
  iron: sm('#2b2d35', 0.6),
};
const Bx: React.FC<{p: V3; s: V3; m: THREE.Material; r?: V3}> = ({p, s, m, r}) => <mesh geometry={BOX} material={m} position={p} scale={s} rotation={r ?? [0, 0, 0]} castShadow receiveShadow />;

/** straw tuft: a fan of thin sticks */
const Tuft: React.FC<{p: V3; dir: V3; n?: number; len?: number; seed?: number}> = ({p, dir, n = 6, len = 0.5, seed = 1}) => {
  const r = rng(seed);
  const base = new THREE.Vector3(...dir).normalize();
  return (
    <group position={p}>
      {Array.from({length: n}, (_, i) => {
        const d = base.clone().add(new THREE.Vector3((r() - 0.5) * 0.9, (r() - 0.5) * 0.9, (r() - 0.5) * 0.9)).normalize();
        const L = len * (0.7 + r() * 0.6);
        const qn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
        return <mesh key={i} geometry={BOX} material={M.straw} position={[d.x * L * 0.5, d.y * L * 0.5, d.z * L * 0.5]} quaternion={qn} scale={[0.07, L, 0.07]} />;
      })}
    </group>
  );
};

interface SCPose {
  face: Face;
  turn?: number; // head yaw (rad, local)
  tilt?: number; // head roll
  nod?: number; // head pitch (+ = look down)
  cover?: number; // 0 arms out on the crossbar .. 1 straw hands over the eyes
  peek?: number; // 0..1 right hand drops away from the eyes (peeking)
  sway?: number; // time, for dangling legs
  max?: boolean; // Max's jacket and hair (the ending)
  glow?: number;
}
const SH = 5.3;
const EYE_L = new THREE.Vector3(-0.38, HEAD_Y - 0.1, 0.95);
const EYE_R = new THREE.Vector3(0.38, HEAD_Y - 0.1, 0.95);
const PEEK_R = new THREE.Vector3(1.3, 4.0, 1.1);
const armQ = (side: number, k: number, target: THREE.Vector3) => {
  if (k <= 0.001) return new THREE.Quaternion();
  const sh = new THREE.Vector3(side * 0.85, SH, 0);
  const d = target.clone().sub(sh).normalize();
  const full = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(side, 0, 0), d);
  return new THREE.Quaternion().slerp(full, clamp(k));
};
const Scarecrow: React.FC<SCPose> = ({face, turn = 0, tilt = 0, nod = 0, cover = 0, peek = 0, sway = 0, max = false, glow = 1}) => {
  const shirt = max ? M.maxRed : M.shirt;
  const qL = armQ(-1, cover, EYE_L);
  const qR = peek > 0.001 ? new THREE.Quaternion().slerpQuaternions(armQ(1, 1, EYE_R), armQ(1, 1, PEEK_R), clamp(peek)) : armQ(1, cover, EYE_R);
  const arm = (side: number, qa: THREE.Quaternion) => (
    <group position={[side * 0.85, SH, 0]} quaternion={qa}>
      <Bx p={[side * 0.8, 0, 0]} s={[1.6, 0.5, 0.55]} m={shirt} />
      {max && <Bx p={[side * 0.8, 0.0, 0]} s={[0.25, 0.52, 0.57]} m={M.maxBlack} />}
      <Tuft p={[side * 1.6, 0, 0]} dir={[side, 0, 0]} n={7} len={0.6} seed={side > 0 ? 3 : 4} />
    </group>
  );
  const legSw = Math.sin(sway * 1.7) * 0.06;
  return (
    <group position={SC} rotation-y={SC_ROT}>
      {/* pole + crossbar */}
      <Bx p={[0, 3.6, -0.35]} s={[0.28, 7.2, 0.28]} m={M.wood} />
      <Bx p={[0, SH, -0.35]} s={[4.6, 0.24, 0.24]} m={M.wood} />
      {/* body */}
      <Bx p={[0, 4.5, 0]} s={[1.7, 2.0, 1.0]} m={shirt} />
      {max ? (
        <>
          <Bx p={[0, 4.5, 0.51]} s={[0.36, 2.0, 0.04]} m={M.maxBlack} />
          <Bx p={[0, 5.45, 0.2]} s={[1.75, 0.2, 0.7]} m={M.maxBlack} />
        </>
      ) : (
        <Bx p={[0.4, 4.2, 0.51]} s={[0.55, 0.55, 0.04]} m={M.patch} />
      )}
      <Bx p={[0, 3.55, 0]} s={[1.76, 0.16, 1.06]} m={M.rope} />
      <group position={[-0.42, 3.4, 0]} rotation-x={legSw}>
        <Bx p={[0, -0.85, 0]} s={[0.62, 1.7, 0.7]} m={M.pants} />
        <Tuft p={[0, -1.7, 0]} dir={[0, -1, 0]} n={6} len={0.45} seed={5} />
      </group>
      <group position={[0.42, 3.4, 0]} rotation-x={-legSw}>
        <Bx p={[0, -0.85, 0]} s={[0.62, 1.7, 0.7]} m={M.pants} />
        <Tuft p={[0, -1.7, 0]} dir={[0, -1, 0]} n={6} len={0.45} seed={6} />
      </group>
      {arm(-1, qL)}
      {arm(1, qR)}
      <Tuft p={[0, 5.55, 0]} dir={[0, 1, 0.3]} n={8} len={0.45} seed={8} />
      {/* head */}
      <group position={[0, HEAD_Y, 0.05]} rotation={[nod, turn, tilt]}>
        <mesh geometry={BOX} material={M.burlap} scale={[1.65, 1.75, 1.55]} castShadow />
        <mesh geometry={PLANE} material={faceMat(face)} position={[0, 0, 0.781]} scale={[1.65, 1.75, 1]} />
        <Bx p={[0, -0.86, 0]} s={[1.25, 0.18, 1.2]} m={M.rope} />
        {/* hat */}
        <group position={[0, 0.95, -0.05]} rotation={[-0.08, 0, 0.12]}>
          <mesh geometry={CYL} material={M.hat} scale={[1.5, 0.1, 1.5]} castShadow />
          <mesh geometry={CYL} material={M.hat} position={[0, 0.4, 0]} scale={[0.82, 0.75, 0.82]} castShadow />
          <mesh geometry={CYL} material={M.band} position={[0, 0.1, 0]} scale={[0.85, 0.16, 0.85]} />
        </group>
        {max ? (
          <>
            {[-0.55, -0.22, 0.12, 0.45].map((x, i) => (
              <Bx key={i} p={[x, 0.74, 0.62]} s={[0.36, 0.3, 0.42]} r={[0.25, 0, -0.35 + i * 0.05]} m={M.maxHair} />
            ))}
            <Bx p={[0.74, 0.55, 0.3]} s={[0.22, 0.42, 0.6]} m={M.maxHair} />
            <Bx p={[-0.74, 0.55, 0.3]} s={[0.22, 0.42, 0.6]} m={M.maxHair} />
          </>
        ) : (
          <>
            <Tuft p={[0.72, 0.55, 0.5]} dir={[1, -0.3, 0.3]} n={5} len={0.4} seed={9} />
            <Tuft p={[-0.72, 0.55, 0.5]} dir={[-1, -0.3, 0.3]} n={5} len={0.4} seed={10} />
          </>
        )}
        {glow > 0 && face.eyes > 0.05 && <pointLight position={[0, 0, 1.6]} color="#8dff4a" intensity={10 * face.eyes * glow} distance={9} decay={2} />}
      </group>
    </group>
  );
};

// ---------------------------------------------------------------- the field: corn, hay bales, lantern
const buildCorn = () => {
  const stalks: THREE.BufferGeometry[] = [];
  const tassels: THREE.BufferGeometry[] = [];
  const r = rng(21);
  const add = (x: number, z: number) => {
    const h = 3.4 + r() * 1.4;
    const s = new THREE.BoxGeometry(0.14, h, 0.14);
    s.translate(x, h / 2, z);
    stalks.push(s);
    for (let i = 0; i < 3; i++) {
      const L = 0.9 + r() * 0.5;
      const leaf = new THREE.BoxGeometry(L, 0.05, 0.22);
      leaf.translate(L / 2, 0, 0);
      leaf.rotateZ(0.35 + r() * 0.5);
      leaf.rotateY(r() * PI * 2);
      leaf.translate(x, h * (0.35 + i * 0.2), z);
      stalks.push(leaf);
    }
    const tt = new THREE.BoxGeometry(0.1, 0.6, 0.1);
    tt.rotateZ((r() - 0.5) * 0.5);
    tt.translate(x, h + 0.25, z);
    tassels.push(tt);
    if (r() < 0.6) {
      const cob = new THREE.BoxGeometry(0.22, 0.6, 0.22);
      cob.rotateZ(0.4);
      cob.translate(x + 0.15, h * 0.55, z);
      tassels.push(cob);
    }
  };
  // rows behind the scarecrow
  for (let x = -27; x >= -40; x -= 1.4) for (let z = 12; z <= 50; z += 1.1) add(x + (r() - 0.5) * 0.5, z + (r() - 0.5) * 0.4);
  // patch on the far side (where the kids hide)
  for (let x = -14; x > -27; x -= 1.4) for (let z = 38.5; z <= 50; z += 1.1) add(x + (r() - 0.5) * 0.5, z + (r() - 0.5) * 0.4);
  // patch on the near side
  for (let x = -16.5; x > -27; x -= 1.4) for (let z = 12; z <= 19.5; z += 1.1) add(x + (r() - 0.5) * 0.5, z + (r() - 0.5) * 0.4);
  return {stalk: mergeGeometries(stalks)!, tassel: mergeGeometries(tassels)!};
};
const CORN = buildCorn();
const cornMat = sm('#4f6a2a', 0.9);
const tasselMat = sm('#b89443', 0.9);
const dirtMat = sm('#4a3a28', 1);
const HB: V3 = [-16.5, 0, 26.5]; // hay bale stack centre
const LANT: V3 = [-14.0, 0, 37.5];
const Field: React.FC = () => (
  <group>
    <mesh geometry={CORN.stalk} material={cornMat} receiveShadow />
    <mesh geometry={CORN.tassel} material={tasselMat} />
    <mesh geometry={PLANE} material={dirtMat} rotation-x={-PI / 2} position={[-25, 0.02, 31]} scale={[26, 40, 1]} receiveShadow />
    {/* hay bales */}
    <Bx p={[HB[0], 0.62, HB[2] - 1.15]} s={[1.35, 1.24, 2.2]} m={M.hay} />
    <Bx p={[HB[0], 0.62, HB[2] + 1.15]} s={[1.35, 1.24, 2.2]} m={M.hay} />
    <Bx p={[HB[0] - 0.05, 1.86, HB[2]]} s={[1.35, 1.24, 2.2]} m={M.hay} r={[0, 0.06, 0]} />
    {[-1.15, 1.15].map((dz) => (
      <React.Fragment key={dz}>
        <Bx p={[HB[0] + 0.69, 0.62, HB[2] + dz - 0.5]} s={[0.02, 1.26, 0.08]} m={M.hayDark} />
        <Bx p={[HB[0] + 0.69, 0.62, HB[2] + dz + 0.5]} s={[0.02, 1.26, 0.08]} m={M.hayDark} />
      </React.Fragment>
    ))}
    <Bx p={[HB[0] + 0.64, 1.86, HB[2] - 0.5]} s={[0.02, 1.26, 0.08]} m={M.hayDark} />
    <Bx p={[HB[0] + 0.64, 1.86, HB[2] + 0.5]} s={[0.02, 1.26, 0.08]} m={M.hayDark} />
    {/* lantern on a post */}
    <Bx p={[LANT[0], 1.5, LANT[2]]} s={[0.2, 3.0, 0.2]} m={M.wood} />
    <Bx p={[LANT[0] - 0.35, 2.95, LANT[2]]} s={[0.8, 0.12, 0.12]} m={M.wood} />
    <Bx p={[LANT[0] - 0.65, 2.55, LANT[2]]} s={[0.32, 0.42, 0.32]} m={M.lantern} />
    <Bx p={[LANT[0] - 0.65, 2.8, LANT[2]]} s={[0.38, 0.08, 0.38]} m={M.iron} />
    <pointLight position={[LANT[0] - 0.9, 2.6, LANT[2]]} color="#ffbe6e" intensity={55} distance={16} decay={2} />
    {/* cool fill light over the clearing so faces stay readable */}
    <pointLight position={[-15, 7, 31]} color="#9fb6ff" intensity={42} distance={24} decay={2} />
  </group>
);

// ---------------------------------------------------------------- count numbers, found ring, straw swirl, flash
const numCache = new Map<number, THREE.SpriteMaterial>();
const numMat = (n: number) => {
  let m = numCache.get(n);
  if (m) return m;
  const tex = canvasTex(256, 256, (g) => {
    g.font = '900 190px Nunito, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(120,255,60,1)';
    g.shadowBlur = 30;
    g.lineWidth = 16;
    g.strokeStyle = '#0d1a08';
    g.strokeText(String(n), 128, 136);
    g.fillStyle = '#c8ff8a';
    g.fillText(String(n), 128, 136);
  });
  m = new THREE.SpriteMaterial({map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false});
  numCache.set(n, m);
  return m;
};
/** numbers that pop next to the scarecrow's head: list of [time, number] */
const Count: React.FC<{t: number; nums: [number, number][]; at: V3; size?: number}> = ({t, nums, at, size = 1.2}) => (
  <>
    {nums.map(([te, n], i) => {
      const u = t - te;
      if (u < 0 || u > 0.75) return null;
      const s = size * (u < 0.12 ? easeOut(u / 0.12) * 1.25 : 1.25 - 0.25 * clamp((u - 0.12) / 0.2));
      const mt = numMat(n);
      mt.opacity = u > 0.55 ? 1 - (u - 0.55) / 0.2 : 1;
      return <sprite key={i} material={mt} position={[at[0], at[1] + u * 0.4, at[2]]} scale={[s, s, 1]} renderOrder={10} />;
    })}
  </>
);
const ringTex = canvasTex(256, 256, (g) => {
  g.translate(128, 128);
  const gr = g.createRadialGradient(0, 0, 60, 0, 0, 126);
  gr.addColorStop(0, 'rgba(120,255,60,0)');
  gr.addColorStop(0.55, 'rgba(150,255,80,0.9)');
  gr.addColorStop(0.7, 'rgba(220,255,180,1)');
  gr.addColorStop(1, 'rgba(80,200,30,0)');
  g.fillStyle = gr;
  g.fillRect(-128, -128, 256, 256);
  const inner = g.createRadialGradient(0, 0, 0, 0, 0, 80);
  inner.addColorStop(0, 'rgba(120,255,60,0.4)');
  inner.addColorStop(1, 'rgba(120,255,60,0.05)');
  g.fillStyle = inner;
  g.beginPath();
  g.arc(0, 0, 80, 0, PI * 2);
  g.fill();
});
const ringMat = new THREE.MeshBasicMaterial({map: ringTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false});
const Found: React.FC<{at: V3; t: number; power?: number; r?: number}> = ({at, t, power = 1, r = 1.4}) => {
  if (power <= 0.01) return null;
  ringMat.opacity = power;
  const pulse = 1 + Math.sin(t * 6) * 0.05;
  return (
    <>
      <mesh geometry={PLANE} material={ringMat} position={[at[0], 0.1, at[2]]} rotation-x={-PI / 2} scale={[r * 2 * pulse, r * 2 * pulse, 1]} />
      <pointLight position={[at[0], 1.2, at[2]]} color="#8dff4a" intensity={16 * power} distance={5} decay={2} />
    </>
  );
};
const flashMat = new THREE.SpriteMaterial({map: softTex('200,255,160'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false});
const Flash: React.FC<{t: number; te: number; at: V3; s?: number}> = ({t, te, at, s = 1}) => {
  const dt = t - te;
  if (dt < 0 || dt > 0.6) return null;
  flashMat.opacity = 1 - dt / 0.6;
  return <sprite material={flashMat} position={at} scale={[s * (1.5 + dt * 6), s * (1.5 + dt * 6), 1]} />;
};
const STRAW = (() => {
  const r = rng(33);
  return Array.from({length: 70}, () => ({a: r() * PI * 2, sp: 4 + r() * 3, rad: 0.8 + r() * 0.9, y0: r() * 3.4, len: 0.25 + r() * 0.3, tilt: r() * PI, delay: r() * 0.5, from: r()}));
})();
/** straw flies from the scarecrow to `at`, swirls around it and rises; t1 = the vanish time */
const Swirl: React.FC<{t: number; at: V3; t0: number; t1: number}> = ({t, at, t0, t1}) => (
  <>
    {STRAW.map((s, i) => {
      const u = t - t0 - s.delay;
      if (u < 0) return null;
      const fly = clamp(u / 0.6);
      const after = Math.max(0, t - t1);
      if (after > 1.2) return null;
      const ang = s.a + u * s.sp;
      const rad = s.rad * (1 - 0.35 * clamp((t - t1 + 0.6) / 0.6)) + after * 2.5;
      const orbit: V3 = [at[0] + Math.cos(ang) * rad, s.y0 + u * 0.35 + after * 1.5, at[2] + Math.sin(ang) * rad];
      const src: V3 = [SC[0] + 1.0, 4.5 + s.from, SC[2] + (s.from - 0.5) * 2];
      const p = mix3(src, orbit, easeOut(fly));
      const sc = after > 0 ? Math.max(0, 1 - after / 1.2) : 1;
      return <mesh key={i} geometry={BOX} material={M.straw} position={p} rotation={[s.tilt + u * 3, ang, s.tilt]} scale={[0.07 * sc, s.len * sc, 0.07 * sc]} />;
    })}
  </>
);

// ---------------------------------------------------------------- cast placement
const S: Record<string, number> = {max: 0.62, newkid: 0.58, zoe: 0.56, sam: 0.6, mia: 0.58};
const NK: V3 = [-17.6, 0, 32.8]; // the new kid, left out in the open
const MX: V3 = [-15.25, 0, 26.6]; // Max hiding, back against the hay bales
const MX9: V3 = [-18.6, 0, 29.6]; // where Max stands when it finds him
const sitY = (s: number) => -1.62 * s * 0.9;
const sitPose: Pose = {legL: -1.4, legR: -1.3, armL: [-0.5, 0, -0.3], armR: [-0.5, 0, 0.3]};
const kid = (k: string, p: V3, rot: number, pose: Pose, ex: Expr, scale?: number, look?: Look) => <Blocky key={k} look={look ?? (CAST as any)[k]} pos={p} rotY={rot} scale={scale ?? S[k]} pose={pose} expr={ex} />;
const toSC = (p: V3) => faceTo(p, SC);
const lookUp: Pose = {headNod: -0.35};
const night = (s: Omit<Shot, 'focus'> & {focus?: V3}): Shot => ({focus: [-17, 0, 30], ...s});
const NUM_AT: V3 = [SC[0] + 0.8, HEAD_Y - 0.3, SC[2] - 1.55]; // beside its head (world -z side)
const yawTo = (p: V3) => faceTo(SC, p) - SC_ROT; // local head yaw that looks at p

// ---------- 1. hook: its eyes light up, the head turns down towards the kids ----------
const hook = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-12.2, 2.3, 33.0]], [3.9, [-12.7, 2.35, 32.8]]]), HEAD, 765, 540, 34);
  const face: Face = {eyes: kf(t, [[0, 0.25], [0.25, 1]]), lx: kf(t, [[0, 0.6], [1.4, 0.1], [3.9, -0.2]]), ly: -0.7, grin: kf(t, [[0, 0.15], [2.5, 0.25], [2.85, 1]])};
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={face} turn={kf(t, [[0, -0.55], [1.6, 0.18]])} tilt={kf(t, [[0, 0.05], [1.6, 0.22], [3.9, 0.3]])} nod={kf(t, [[0, 0.05], [1.6, 0.22]])} sway={t} />
        {kid('zoe', [-20.6, 0, 31.6], faceTo([-20.6, 0, 31.6], [-12.2, 0, 33.0]) + 0.45, {...shake(t, 1), headNod: -0.05, headTurn: -0.35, armL: [-0.6, 0, -0.5], armR: [-0.6, 0, 0.5]}, 'scared')}
        {kid('newkid', [-20.4, 0, 29.85], faceTo([-20.4, 0, 29.85], [-12.2, 0, 33.0]) - 0.35, {...shake(t, 2), headTurn: 0.3}, 'shock')}
      </>
    ),
  });
};

// ---------- 2. it covers its eyes and counts; the kids scatter ----------
const ruleS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-11.6, 2.6, 28.6]], [2.95, [-12.2, 2.7, 28.9]]]), [SC[0], 4.6, SC[2]], 830, 560);
  const face: Face = {eyes: kf(t, [[0.9, 1], [1.4, 0.6]]), lx: 0, ly: -0.5, grin: 0.6};
  const run = (k: string, from: V3, to: V3, t0: number, seed: number) => {
    const a = clamp((t - t0) / 2.4);
    return kid(k, mix3(from, to, a), a > 0 ? faceTo(from, to) : toSC(from), a > 0 ? runPose(t, 5.5, S[k]) : shake(t, seed), 'scared');
  };
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={face} cover={kf(t, [[0.8, 0], [1.4, 1]])} tilt={0.15} sway={t} />
        <Count t={t} nums={[[1.9, 1], [2.3, 2], [2.7, 3]]} at={NUM_AT} size={1.5} />
        {run('zoe', [-18.5, 0, 31.0], [-17.0, 0, 41.5], 0.15, 1)}
        {run('sam', [-17.6, 0, 33.0], [-19.5, 0, 42.0], 0.35, 2)}
        {run('mia', [-16.6, 0, 29.5], [-14.5, 0, 40.5], 0.05, 3)}
        {run('newkid', [-18.4, 0, 28.6], [-16.0, 0, 23.0], 0.5, 4)}
      </>
    ),
  });
};

// ---------- 3. everyone hid; Max took the best spot (behind the hay bales) ----------
const hideS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-9.4, 2.2, 23.2]], [2.43, [-9.9, 2.2, 23.5]]]), [-16.2, 1.5, 27.2], 980, 540);
  const face: Face = {eyes: 0.6, lx: 0, ly: -0.5, grin: 0.6};
  const run = clamp((t - 0.1) / 0.9);
  const slide = clamp((t - 1.0) / 0.35);
  const from: V3 = [-13.4, 0, 31.0];
  const stand: V3 = [MX[0] + 0.1, 0, MX[2] - 0.2];
  const pos: V3 = slide > 0 ? [mix(stand[0], MX[0], slide), mix(0, sitY(S.max), slide), MX[2]] : mix3(from, stand, run);
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={face} cover={1} tilt={0.15} sway={t} />
        <Count t={t} nums={[[0.5, 4], [1.6, 5]]} at={NUM_AT} size={1.4} />
        {slide > 0
          ? kid('max', pos, PI / 2 + 0.25, {...sitPose, ...idle(t), armR: [-0.4, 0, 0.6], headTurn: 0.25}, 'smug')
          : kid('max', pos, faceTo(from, stand), runPose(t, 6, S.max), 'grin')}
        {t < 0.9 && kid('zoe', mix3([-17.0, 0, 41.5], [-18.5, 0, 46.5], clamp(t / 0.9)), faceTo([-17, 0, 41.5], [-18.5, 0, 46.5]), runPose(t, 5, S.zoe), 'scared')}
      </>
    ),
  });
};

// ---------- 4. and wouldn't let the new kid in ----------
const shutS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-14.0, 2.3, 20.2]], [1.8, [-14.2, 2.3, 20.6]]]), [-14.3, 1.4, 26.6], 1000, 540);
  const arrive = clamp(t / 0.5);
  const nkFrom: V3 = [-13.0, 0, 30.0];
  const nkAt: V3 = [-13.25, 0, 26.7];
  const nkGo: V3 = [-13.4, 0, 33.5];
  const back = clamp((t - 0.95) / 0.85);
  const nkPos: V3 = back > 0 ? mix3(nkAt, nkGo, back) : mix3(nkFrom, nkAt, arrive);
  const nkRot = back > 0 ? faceTo(nkAt, nkGo) : arrive < 1 ? faceTo(nkFrom, nkAt) : -PI / 2 - 0.6;
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={{eyes: 0.6, lx: 0, ly: -0.5, grin: 0.6}} cover={1} tilt={0.15} sway={t} />
        {kid('max', [MX[0], sitY(S.max), MX[2]], PI / 2 + 0.6, {...sitPose, armR: t > 0.35 ? [-1.6, 0, 0.25 + Math.sin(t * 14) * 0.12] : [-0.5, 0, 0.3], headNod: -0.1}, 'mean')}
        {kid('newkid', nkPos, nkRot, arrive < 1 || back > 0 ? walkPose(t, back > 0 ? 3 : 5, S.newkid) : {...idle(t), armL: [-0.7, 0, -0.2], armR: [-0.9, 0, 0.3]}, back > 0 || t > 0.8 ? 'sad' : 'scared')}
      </>
    ),
  });
};

// ---------- 5. eight... nine... ten (close on the covered face; on ten the hands drop, eyes blaze) ----------
const tenS = (t: number): Shot => {
  const T10 = 1.58;
  const c0 = aim([-17.4, 5.7, 30.9], HEAD, 820, 540, 50);
  const c1 = aim([-18.6, 6.0, 30.5], HEAD, 820, 540, 50);
  const cam = camMix(c0, c1, kf(t, [[T10 - 0.1, 0], [T10 + 0.2, 1]]));
  const face: Face = {eyes: kf(t, [[T10, 0.3], [T10 + 0.12, 1]]), lx: 0, ly: -0.3, grin: kf(t, [[T10, 0.5], [T10 + 0.3, 1]])};
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={face} cover={kf(t, [[T10 - 0.05, 1], [T10 + 0.15, 0]])} tilt={kf(t, [[0, 0.15], [T10 + 0.2, 0.3]])} sway={t} />
        <Count t={t} nums={[[0.1, 8], [0.82, 9], [T10, 10]]} at={[SC[0] + 1.7, 5.0, SC[2] + 0.1]} size={0.75} />
        <Flash t={t} te={T10} at={[SC[0] + 1.2, HEAD_Y, SC[2]]} s={1.0} />
      </>
    ),
  });
};

// ---------- 6. its head turned... right at the new kid ----------
const turnS = (t: number): Shot => {
  const CUT = 1.05;
  const tgt = yawTo(NK);
  if (t < CUT) {
    const cam = aim(kf3(t, [[0, [-17.2, 5.4, 26.2]], [CUT, [-17.5, 5.5, 26.5]]]), HEAD, 800, 560);
    return night({
      cam,
      node: (
        <>
          <Field />
          <Scarecrow face={{eyes: 1, lx: kf(t, [[0, 0], [0.9, 0.9]]), ly: -0.5, grin: 1}} turn={kf(t, [[0.05, -0.6], [0.95, tgt]])} tilt={0.3} nod={0.15} sway={t} />
          {kid('newkid', NK, toSC(NK), shake(t, 2), 'scared')}
        </>
      ),
    });
  }
  const u = t - CUT;
  const cam = aim(kf3(u, [[0, [-21.0, 5.6, 29.4]], [1.4, [-20.6, 5.3, 29.7]]]), [NK[0], 1.7, NK[2]], 1000, 540);
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={{eyes: 1, lx: 0.9, ly: -0.8, grin: 1}} turn={tgt} tilt={0.3} nod={0.15} sway={t} />
        <Found at={NK} t={t} power={kf(u, [[0, 0], [0.2, 1]])} />
        <Flash t={u} te={0.02} at={[NK[0], 0.8, NK[2]]} s={1.1} />
        {kid('newkid', NK, toSC(NK), {bob: Math.sin(t * 30) * 0.01, ...lookUp, armL: [-0.4, 0, -0.5], armR: [-0.4, 0, 0.5]}, 'scared')}
        {kid('max', [MX[0], sitY(S.max), MX[2]], PI / 2 + 0.2, {...sitPose, headTurn: 0.6}, 'shock')}
      </>
    ),
  });
};

// ---------- 7. Max could have stayed hidden (peeks around the bales, guilty) ----------
const couldS = (t: number): Shot => {
  const CAMP: V3 = [-11.6, 2.0, 22.6];
  const cam = aim(kf3(t, [[0, CAMP], [1.8, [-11.9, 2.0, 22.9]]]), [MX[0] - 0.4, 1.3, MX[2] + 0.9], 980, 560);
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={{eyes: 1, lx: 0.9, ly: -0.8, grin: 1}} turn={yawTo(NK)} tilt={0.3} nod={0.15} sway={t} />
        <Found at={NK} t={t} />
        {kid('max', [MX[0], sitY(S.max), MX[2]], faceTo(MX, CAMP) + 0.35, {...sitPose, headTurn: kf(t, [[0, 0.0], [0.6, 0.45]]), headNod: kf(t, [[0.6, 0], [1.4, 0.15]]), armL: [-0.9, 0, -0.2], armR: [-0.5, 0, 0.3]}, t < 0.55 ? 'shock' : 'sad')}
        {kid('newkid', NK, toSC(NK), {bob: Math.sin(t * 30) * 0.01, ...lookUp}, 'scared')}
      </>
    ),
  });
};

// ---------- 8. but he jumped out and shouted: over here! (the ring jumps to Max) ----------
const overS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-9.6, 2.6, 34.8]], [2.53, [-10.0, 2.7, 34.4]]]), [-18.2, 2.0, 29.6], 960, 560);
  const up = clamp((t - 0.15) / 0.3);
  const leap = clamp((t - 0.45) / 0.45);
  const stand: V3 = [MX[0] + 0.3, 0, MX[2] + 1.6];
  let pos: V3;
  if (leap <= 0) pos = [mix(MX[0], stand[0], up), mix(sitY(S.max), 0, up), mix(MX[2], stand[2], up)];
  else pos = [mix(stand[0], MX9[0], leap), Math.sin(leap * PI) * 0.9, mix(stand[2], MX9[2], leap)];
  const landed = leap >= 1;
  const SNAP = 1.65;
  const ringAt = mix3(NK, MX9, clamp((t - SNAP) / 0.25));
  const wave = Math.sin(t * 14) * 0.35;
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={{eyes: 1, lx: kf(t, [[SNAP, 0.9], [SNAP + 0.15, -0.8]]), ly: -0.6, grin: 1}} turn={kf(t, [[SNAP - 0.05, yawTo(NK)], [SNAP + 0.12, yawTo(MX9)]])} tilt={0.3} nod={0.12} sway={t} />
        <Found at={ringAt} t={t} />
        {kid('max', pos, landed ? toSC(MX9) + 0.75 : faceTo(stand, MX9), landed ? {...idle(t), armL: [-2.8 + wave, 0, -0.3], armR: [-2.8 - wave, 0, 0.3]} : leap > 0 ? {armL: [-2.4, 0, -0.3], armR: [-2.4, 0, 0.3], legL: -0.7, legR: 0.4, lean: 0.2} : runPose(t, 5, S.max), landed ? 'shock' : 'scared')}
        {kid('newkid', NK, t < SNAP + 0.2 ? toSC(NK) : faceTo(NK, MX9), t < SNAP + 0.2 ? {bob: Math.sin(t * 30) * 0.01, ...lookUp} : {...idle(t), armL: [-0.6, 0, -0.3], armR: [-0.6, 0, 0.3]}, t < SNAP + 0.2 ? 'scared' : 'shock')}
      </>
    ),
  });
};

// ---------- 9. the straw swirled around him... and Max was gone ----------
const goneS = (t: number): Shot => {
  const cam = aim(kf3(t, [[0, [-10.0, 2.5, 35.6]], [3.5, [-10.5, 2.6, 35.2]]]), [-18.0, 1.9, 31.0], 940, 540);
  const T1 = 2.15;
  const rise = clamp((t - 0.9) / (T1 - 0.9));
  const sc = mix(S.max, 0.05, clamp((t - (T1 - 0.35)) / 0.35) ** 1.5);
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow face={{eyes: kf(t, [[T1, 1], [T1 + 0.8, 0.35]]), lx: -0.8, ly: -0.6, grin: kf(t, [[T1, 1], [T1 + 0.8, 0.3]])}} turn={kf(t, [[T1 + 0.2, yawTo(MX9)], [T1 + 1.2, -0.1]])} tilt={kf(t, [[T1, 0.3], [T1 + 1.2, 0.12]])} nod={0.12} sway={t} />
        <Found at={MX9} t={t} power={kf(t, [[T1, 1], [T1 + 0.4, 0]])} />
        <Swirl t={t} at={MX9} t0={0.05} t1={T1} />
        <Flash t={t} te={T1} at={[MX9[0], 2.4, MX9[2]]} s={1.6} />
        {t < T1 &&
          kid('max', [MX9[0], rise * 0.8 + Math.sin(t * 5) * 0.05, MX9[2]], toSC(MX9) + 0.9 + rise * 0.5, {armL: [-0.3, 0, -0.6 - rise * 0.4], armR: [-0.3, 0, 0.6 + rise * 0.4], legL: 0.15, legR: -0.1}, t < 0.8 ? 'scared' : 'sad', sc)}
        {kid('newkid', [NK[0] + 0.4, 0, NK[2] + 0.4], faceTo(NK, MX9), {...shake(t, 4), armL: [-1.4 - Math.min(0.6, Math.max(0, t - T1)), 0, -0.2], armR: [-0.4, 0, 0.3]}, t < T1 + 0.2 ? 'shock' : 'sad')}
      </>
    ),
  });
};

// ---------- 10. now every midnight, the new kid hears the scarecrow counting... in Max's voice ----------
const endS = (t: number): Shot => {
  const NKE: V3 = [-15.4, 0, 34.6];
  const c0 = aim([-8.6, 2.6, 38.4], [-19.5, 3.4, 31.6], 900, 540);
  const c1 = aim([-17.3, 5.7, 31.2], HEAD, 860, 540);
  const k = kf(t, [[1.6, 0], [3.3, 1]]);
  const cam = camMix(c0, c1, k);
  const PEEK = 4.4;
  const face: Face = {eyes: kf(t, [[PEEK, 0.35], [PEEK + 0.15, 1]]), lx: kf(t, [[PEEK, 0], [PEEK + 0.3, -0.2]]), ly: kf(t, [[PEEK, -0.6], [PEEK + 0.3, -0.2]]), grin: kf(t, [[PEEK + 0.1, 0.4], [PEEK + 0.5, 1]])};
  return night({
    cam,
    node: (
      <>
        <Field />
        <Scarecrow max face={face} cover={kf(t, [[0.4, 0], [1.2, 1]])} peek={kf(t, [[PEEK - 0.1, 0], [PEEK + 0.25, 1]])} tilt={kf(t, [[0, 0.12], [PEEK + 0.3, 0.28]])} sway={t} />
        <Count t={t} nums={[[2.4, 1], [2.9, 2], [3.4, 3], [3.9, 4]]} at={[SC[0] + 1.7, 4.55, SC[2] + 0.1]} size={0.75} />
        {kid('newkid', NKE, toSC(NKE), {...idle(t), headNod: -0.15, armL: [-0.2, 0, -0.1], armR: [-0.2, 0, 0.1]}, 'sad')}
      </>
    ),
  });
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, rule: ruleS, hide: hideS, shut: shutS, ten: tenS, turn: turnS, could: couldS, over: overS, gone: goneS, end: endS};
