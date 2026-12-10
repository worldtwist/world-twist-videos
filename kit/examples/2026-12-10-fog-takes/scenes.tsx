import React from 'react';
import * as THREE from 'three';
import {Blocky, CAST, Expr, Look, Pose} from './Blocky';
import {clamp, kf, kf3, rng, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night'; // optional per-shot override of src/look.json
  focus: V3;
  node: React.ReactNode;
}

const PI = Math.PI;
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({
  walk: (t * speed * 2.3) / Math.max(0.5, scale),
  walkAmp: amp,
});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const laugh = (t: number, seed = 0): Pose => ({
  bob: Math.abs(Math.sin(t * 16 + seed)) * 0.16,
  headNod: -0.25 + Math.sin(t * 16 + seed) * 0.05,
  armL: [-0.55, 0, -0.35],
  armR: [-0.55, 0, 0.35],
});
const expr = (t: number, keys: [number, Expr][]): Expr => {
  let e = keys[0][1];
  for (const [k, v] of keys) if (t >= k) e = v;
  return e;
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const crossed: Pose = {armL: [-1.05, 0, 0.95], armR: [-1.15, 0, -0.95]};

// ---------------------------------------------------------------- the fog
const puffTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = rng(9);
  for (let i = 0; i < 7; i++) {
    const x = 34 + r() * 60;
    const y = 34 + r() * 60;
    const rad = 26 + r() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const PUFF = [0.55, 0.75, 0.95].map((o) => new THREE.SpriteMaterial({map: puffTex, color: '#8d9bb8', transparent: true, opacity: o, depthWrite: false, fog: false}));

/** a bank of fog rolling toward +z; `front` is the world z of its leading edge */
const FogBank: React.FC<{t: number; front: number; x0?: number; x1?: number; depth?: number; height?: number; n?: number; seed?: number; tendril?: number}> = ({
  t, front, x0 = -16, x1 = 22, depth = 26, height = 8, n = 130, seed = 1, tendril = 0,
}) => {
  const r = rng(seed * 77);
  const items: React.ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const u = r(), v = r(), w = r(), sz = r(), m = Math.floor(r() * 3);
    const edge = v < 0.12; // the leading edge: low, small curls
    const z = front - (edge ? v / 0.12 : v) * (edge ? 2.5 : depth) + Math.sin(t * 0.5 + i) * 0.35;
    const x = x0 + u * (x1 - x0) + Math.sin(t * 0.35 + i * 1.7) * 0.6;
    const y = edge ? 0.3 + w * 1.2 : 0.4 + Math.pow(w, 1.6) * height;
    const s = (edge ? 1.6 : 2.6) + sz * (edge ? 1.6 : 4.2);
    items.push(<sprite key={i} material={PUFF[m]} position={[x, y, z]} scale={[s * 1.6, s, 1]} />);
  }
  // low tendrils that crawl ahead of the bank
  for (let i = 0; i < tendril; i++) {
    const u = r(), v = r(), sz = r();
    items.push(<sprite key={'t' + i} material={PUFF[0]} position={[x0 + u * (x1 - x0), 0.35 + v * 0.5, front + 0.6 + v * 2.2 + Math.sin(t * 2 + i) * 0.25]} scale={[2.2 + sz * 1.5, 0.9 + sz * 0.6, 1]} />);
  }
  return <>{items}</>;
};

/** fog closing in around one spot (radius shrinks, puffs thicken) */
const Swallow: React.FC<{t: number; at: V3; k: number}> = ({t, at, k}) => {
  if (k <= 0) return null;
  const r = rng(321);
  const items: React.ReactNode[] = [];
  const n = 46;
  for (let i = 0; i < n; i++) {
    const a = r() * PI * 2 + t * (0.6 + r() * 0.6);
    const rad = mix(3.2, 0.2, k) + r() * mix(1.6, 0.7, k);
    const y = 0.3 + r() * 3.6;
    const s = 1.3 + r() * 1.6;
    items.push(<sprite key={i} material={PUFF[1 + (i % 2)]} position={[at[0] + Math.cos(a) * rad, y, at[2] + Math.sin(a) * rad * 0.8]} scale={[s * 1.5 * Math.min(1, k * 2.2), s * Math.min(1, k * 2.2), 1]} />);
  }
  return <>{items}</>;
};

// ---------------------------------------------------------------- Max's house (right side, z = -45)
const HZ = -45;
const DOOR_X = 11.45;
const WALK_Z = -45.4;
const doorGlow = new THREE.MeshBasicMaterial({color: '#ffcf86'});
const doorPanel = new THREE.MeshStandardMaterial({color: '#2f5f8f', roughness: 0.6});
const Door: React.FC<{open: number}> = ({open}) => (
  <group>
    {open > 0.01 && (
      <mesh position={[11.33, 1.8, HZ]} rotation-y={-PI / 2} material={doorGlow}>
        <planeGeometry args={[1.8, 3.6]} />
      </mesh>
    )}
    <group position={[11.22, 0, HZ - 0.9]} rotation-y={-open * 1.7}>
      <mesh position={[0, 1.8, 0.9]} material={doorPanel} castShadow>
        <boxGeometry args={[0.1, 3.6, 1.8]} />
      </mesh>
    </group>
    {open > 0.01 && <pointLight position={[10.2, 2.4, HZ]} color="#ffc27a" intensity={30 * Math.min(1, open * 4)} distance={12} decay={2} />}
  </group>
);

const FOGKID: Look = {...CAST.newkid, key: 'fogkid', skin: '#b7c3d8', c1: '#9aa7bd', c2: '#8592ab', shoes: '#c8d2e2', hairColor: '#6f7b90', accent: '#8e9bb2', glowEyes: '#dff4ff'};

const S_MAX = 0.7;
const S_KID = 0.56;

// ---------- 1. hook: the fog rolls down the street, everyone runs home ----------
const hook = (t: number): Shot => {
  const front = -70 + 2.2 * t;
  const run = (z0: number, ph: number) => z0 + 3.2 * t;
  return {
    cam: {pos: [1.6, 3.6, -30 - 0.3 * t], look: [0.9, 2.4, -60]},
    focus: [0, 0, -42],
    node: (
      <>
        <FogBank t={t} front={front} seed={1} />
        <Blocky look={CAST.mia} pos={[-0.9, 0, run(-58, 0)]} scale={0.6} pose={{...walkPose(t, 3.2, 0.6, 1.3), lean: 0.15}} expr="scared" />
        <Blocky look={CAST.sam} pos={[1.5, 0, run(-61, 0)]} scale={0.62} pose={{...walkPose(t + 0.3, 3.2, 0.62, 1.3), lean: 0.15}} expr="scared" />
        <Blocky look={CAST.zoe} pos={[0.3, 0, run(-64.5, 0)]} scale={0.58} pose={{...walkPose(t + 0.6, 3.2, 0.58, 1.3), lean: 0.15}} expr="shock" />
      </>
    ),
  };
};

// ---------- 2. Max, the town bully, just laughed ----------
const bully = (t: number): Shot => ({
  cam: {pos: [1.6, 3.0, -44 + 8.8 - 0.4 * t], look: [0.4, 2.2, -45.5]},
  focus: [0, 0, -45],
  node: (
    <>
      <FogBank t={t + 5.5} front={-58 + 2.2 * t} seed={1} />
      <Blocky look={CAST.max} pos={[0.3, 0, -44]} rotY={0.15} scale={S_MAX} pose={laugh(t)} expr="laugh" />
      <Blocky look={CAST.sam} pos={[2.4, 0, -50 + 3.2 * t]} scale={0.62} pose={{...walkPose(t, 3.2, 0.62, 1.3), lean: 0.15}} expr="scared" />
    </>
  ),
});

// ---------- 3. blocking the new kid's way home (on the sidewalk, in front of Max's house) ----------
const KID3: V3 = [1.2, 0, -46.4];
const MAX3: V3 = [1.25, 0, -43.7];
const block = (t: number): Shot => {
  const kz = mix(-50.5, KID3[2], clamp(t / 1.1));
  const mk = clamp((t - 0.7) / 0.55);
  const maxP: V3 = [mix(3.0, MAX3[0], mk), 0, mix(-41.5, MAX3[2], mk)];
  return {
    cam: {pos: [9.6, 3.6, -40.4 - 0.2 * t], look: [0.6, 2.0, -44.6]},
    focus: [2, 0, -45],
    node: (
      <>
        <FogBank t={t + 7.7} front={-66 + 2.2 * t} seed={1} />
        <Blocky
          look={CAST.newkid}
          pos={[KID3[0], 0, kz]}
          rotY={0.5}
          scale={S_KID}
          pose={t < 1.1 ? walkPose(t, 3.6, S_KID) : {...idle(t), headTurn: kf(t, [[2.0, 0], [2.4, 0.5]])}}
          expr={expr(t, [[0, 'smile'], [1.2, 'scared']])}
        />
        <Blocky
          look={CAST.max}
          pos={maxP}
          rotY={mix(-0.6, PI - 0.5, mk)}
          scale={S_MAX}
          pose={t < 1.25 ? walkPose(t, 2.4, S_MAX) : {...idle(t, 1), ...crossed, headNod: -0.12}}
          expr="smug"
        />
        <Door open={0} />
      </>
    ),
  };
};

// ---------- 4. then the fog came ----------
const fog = (t: number): Shot => {
  const front = kf(t, [[0, -59.5], [0.45, -58], [1.5, -48.5]], (x) => x * x * (3 - 2 * x));
  const look = kf(t, [[0.5, 0], [0.9, 1]]);
  return {
    cam: {pos: [8.5, 3.3, -36.5 + 0.3 * t], look: [0.8, 2.6, -46.0]},
    focus: [2, 0, -45],
    node: (
      <>
        <FogBank t={t + 10.8} front={front} seed={1} />
        <Blocky look={CAST.newkid} pos={KID3} rotY={0.5} scale={S_KID} pose={{...idle(t), headTurn: 0.5 + 0.5 * look}} expr="scared" />
        <Blocky look={CAST.max} pos={MAX3} rotY={mix(PI - 0.5, 0.4, look)} scale={S_MAX} pose={{...idle(t, 1), armL: [-0.4, 0, -0.3], armR: [-0.4, 0, 0.3]}} expr={t > 0.5 ? 'scared' : 'smug'} />
        <Door open={0} />
      </>
    ),
  };
};

// ---------- 5. Max ran... tripped... the fog crawls over his feet ----------
const TRIP: V3 = [1.3, 0, -41.6];
const trip = (t: number): Shot => {
  const z = t < 0.67 ? mix(MAX3[2], TRIP[2], t / 0.67) : TRIP[2];
  const lean = kf(t, [[0.67, 0], [1.0, PI / 2]], (x) => x * x);
  const front = -47.5 + 1.1 * t;
  const kidRun = clamp(t / 1.9);
  const kid: V3 = kidRun < 0.25 ? [mix(KID3[0], 4.2, kidRun / 0.25), 0, mix(KID3[2], WALK_Z, kidRun / 0.25)] : [mix(4.2, 10.4, (kidRun - 0.25) / 0.75), 0, WALK_Z];
  return {
    cam: {pos: [-0.6, 3.4, -30.5], look: [1.6, 1.0, -41.0]},
    focus: [2, 0, -42],
    node: (
      <>
        <FogBank t={t + 12.7} front={front} seed={1} tendril={Math.round(clamp((t - 1.2) / 1.2) * 30)} x0={-8} x1={9} />
        <Blocky
          look={CAST.max}
          pos={[TRIP[0], 0, z]}
          scale={S_MAX}
          pose={t < 0.67 ? walkPose(t, 3.3, S_MAX, 1.3) : {lean, armL: [-2.6 * clamp((t - 0.67) / 0.3), 0, -0.2], armR: [-2.6 * clamp((t - 0.67) / 0.3), 0, 0.2], headNod: -1.0 * clamp((t - 1.1) / 0.3)}}
          expr={expr(t, [[0, 'scared'], [0.7, 'shock'], [1.3, 'scared']])}
        />
        <Blocky look={CAST.newkid} pos={kid} rotY={kidRun < 0.25 ? 1.0 : PI / 2} scale={S_KID} pose={t < 1.9 ? walkPose(t, 4, S_KID, 1.2) : idle(t)} expr="scared" />
        <Door open={clamp((t - 1.7) / 0.4)} />
      </>
    ),
  };
};
const lying: Pose = {lean: PI / 2, armL: [-2.6, 0, -0.2], armR: [-2.6, 0, 0.2], headNod: -1.0};

// ---------- 6. every door slammed shut... except one ----------
const doors = (t: number): Shot => ({
  cam: {pos: kf3(t, [[0, [-0.5, 8.5, -31.5]], [1.3, [0.3, 8.0, -32.5]], [1.9, [4.6, 3.4, -37.4]]]), look: kf3(t, [[0, [10, 2.5, -52]], [1.3, [10.5, 2.5, -51]], [1.9, [10.2, 2.0, HZ]]])},
  focus: [6, 0, HZ],
  node: (
    <>
      <FogBank t={t + 16.1} front={-46.6} seed={1} tendril={30} x0={-8} x1={9} />
      <Blocky look={CAST.max} pos={TRIP} scale={S_MAX} pose={lying} expr="scared" />
      <Blocky look={CAST.newkid} pos={[10.5, 0, HZ]} rotY={mix(PI / 2, -PI / 2 + 0.6, clamp((t - 1.45) / 0.4))} scale={S_KID} pose={{...idle(t), headTurn: t > 1.45 ? 0 : 0.6}} expr={t > 1.9 ? 'sad' : 'scared'} />
      <Door open={1} />
    </>
  ),
});

// ---------- 7. the new kid runs back, pulls Max up, pushes him through the door ----------
const KID7: V3 = [-0.4, 0, -40.2];
const save = (t: number): Shot => {
  // new kid: door -> along the path -> beside Max
  const a = clamp((t - 0.25) / 1.1);
  const kidOut: V3 = a < 0.75 ? [mix(10.5, 3.6, a / 0.75), 0, mix(HZ, -44.4, a / 0.75)] : [mix(3.6, KID7[0], (a - 0.75) / 0.25), 0, mix(-44.4, KID7[2], (a - 0.75) / 0.25)];
  const rise = clamp((t - 1.45) / 0.5);
  // both run to the door
  const b = clamp((t - 2.05) / 1.55);
  const maxP: V3 = b < 0.35 ? [mix(TRIP[0], 4.6, b / 0.35), 0, mix(TRIP[2], WALK_Z, b / 0.35)] : [mix(4.6, 12.2, (b - 0.35) / 0.65), 0, WALK_Z];
  const c = clamp((t - 2.15) / 1.6);
  const kidIn: V3 = c < 0.35 ? [mix(KID7[0], 3.2, c / 0.35), 0, mix(KID7[2], -44.3, c / 0.35)] : [mix(3.2, 9.9, (c - 0.35) / 0.65), 0, -44.3];
  const kid = t < 2.15 ? kidOut : kidIn;
  const kidRot = t < 1.3 ? (a < 0.75 ? -PI / 2 : -0.7) : t < 2.15 ? PI / 2 - 0.2 : c < 0.35 ? 2.4 : PI / 2;
  return {
    cam: {pos: kf3(t, [[0, [8.4, 6.4, -29.5]], [1.3, [5.2, 5.6, -29.8]], [2.05, [5.2, 5.6, -29.8]], [3.9, [10.2, 5.6, -31.5]]]), look: kf3(t, [[0, [6.5, 1.6, -43]], [1.3, [1.6, 1.6, -41.2]], [2.05, [1.8, 1.6, -41.2]], [3.9, [9.0, 1.8, -45]]])},
    focus: [5, 0, -43],
    node: (
      <>
        <FogBank t={t + 18.7} front={-46.6} seed={1} tendril={30} x0={-8} x1={9} />
        {maxP[0] < 12.0 && (
          <Blocky
            look={CAST.max}
            pos={t < 2.05 ? TRIP : maxP}
            rotY={t < 2.05 ? 0 : b < 0.35 ? 2.4 : PI / 2}
            scale={S_MAX}
            pose={t < 2.05 ? {lean: (PI / 2) * (1 - rise), armL: [-2.6 * (1 - rise), 0, -0.2], armR: [-2.6 * (1 - rise), 0, 0.2], headNod: -1.0 * (1 - rise)} : {...walkPose(t, 5, S_MAX, 1.3), lean: 0.15}}
            expr="scared"
          />
        )}
        <Blocky
          look={CAST.newkid}
          pos={kid}
          rotY={kidRot}
          scale={S_KID}
          pose={t < 1.35 ? walkPose(t, 6, S_KID, 1.3) : t < 2.15 ? {armR: [-1.5 * rise - 0.2, 0, 0], armL: [-1.2 * rise - 0.2, 0, 0], lean: -0.12 * rise} : {...walkPose(t, 5, S_KID, 1.1), armL: [-1.4, 0, 0], armR: [-1.4, 0, 0], lean: 0.2}}
          expr={t < 2.15 ? 'scared' : 'mean'}
        />
        <Door open={1} />
      </>
    ),
  };
};

// ---------- 8. the door closed... and the fog took the new kid ----------
const KID8: V3 = [10.35, 0, HZ];
const taken = (t: number): Shot => {
  const k = clamp((t - 1.3) / 1.15);
  return {
    cam: {pos: kf3(t, [[0, [5.4, 3.5, -36.6]], [3.6, [6.2, 3.3, -38.0]]]), look: [9.9, 1.9, HZ]},
    focus: [8, 0, HZ],
    node: (
      <>
        <FogBank t={t + 22.7} front={-46.6} seed={1} tendril={30} x0={-8} x1={9} />
        {t < 2.45 && (
          <Blocky
            look={CAST.newkid}
            pos={KID8}
            rotY={mix(PI / 2, -PI / 2 + 0.75, clamp((t - 0.8) / 0.4))}
            scale={S_KID}
            pose={{...idle(t), armL: [kf(t, [[0, -1.4], [0.4, -0.2]]), 0, 0], armR: [kf(t, [[0, -1.4], [0.4, -0.2]]), 0, 0]}}
            expr={expr(t, [[0, 'scared'], [1.6, 'shock']])}
          />
        )}
        <Swallow t={t} at={KID8} k={k} />
        <Door open={kf(t, [[0.2, 1], [0.5, 0]], (x) => x * x)} />
      </>
    ),
  };
};

// ---------- 9. now every night at nine... the door open just a crack ----------
const FK: V3 = [7.2, 0, -45.0];
const end = (t: number): Shot => {
  const reveal = clamp((t - 2.9) / 0.6);
  return {
    cam: {pos: kf3(t, [[0, [3.0, 3.8, -34.5]], [5.2, [3.8, 3.5, -36.8]]]), look: [8.8, 2.3, -45.4]},
    focus: [8, 0, HZ],
    node: (
      <>
        <FogBank t={t + 26.3} front={-47.2} seed={1} tendril={24} x0={-8} x1={9} />
        {reveal > 0 && <Blocky look={FOGKID} pos={FK} rotY={-0.6} scale={S_KID} pose={{bob: Math.sin(t * 1.2) * 0.03}} expr="smile" />}
        {reveal < 1 && <Swallow t={t} at={FK} k={1 - reveal * 0.9} />}
        <Door open={0.13} />
      </>
    ),
  };
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, bully, block, fog, trip, doors, save, taken, end};
