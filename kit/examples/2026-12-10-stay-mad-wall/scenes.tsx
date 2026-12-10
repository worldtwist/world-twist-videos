import React from 'react';
import * as THREE from 'three';
import {Blocky, CAST, Expr, Pose} from './Blocky';
import {Burst} from './fx';
import {LUNCH} from './World';
import {add, clamp, kf, kf3, rng, step, V3} from './util';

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
/** arms crossed, stubborn */
const crossed = (t: number, seed = 0): Pose => ({...idle(t, seed), armL: [-1.05, 0, 0.95], armR: [-1.15, 0, -0.95]});
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

// ---------------------------------------------------------------- the wall
const BW = 1.0;
const BH = 0.5;
const BD = 0.7;
const BRICK = new THREE.BoxGeometry(BW - 0.06, BH - 0.06, BD);
const CORE = new THREE.BoxGeometry(1, 1, 1);
const BRICK_MATS = ['#c4553a', '#b84a33', '#d0653f', '#a94430', '#c95e45'].map((c) => new THREE.MeshStandardMaterial({color: c, roughness: 0.85}));
const CORE_MAT = new THREE.MeshStandardMaterial({color: '#e8dcc6', roughness: 0.95});
type FallFn = (r: number, c: number) => number | undefined;

/** brick wall along its local x; rows can be fractional (top row pops in); fall(r,c) = time that brick tumbles off */
const Wall: React.FC<{t: number; pos: V3; rotY?: number; cols: number; rows: number; fall?: FallFn; seed?: number}> = ({t, pos, rotY = 0, cols, rows, fall, seed = 1}) => {
  const L = cols * BW;
  const R = Math.ceil(rows - 1e-4);
  const items: React.ReactNode[] = [];
  let core = 0;
  let coreOpen = true;
  for (let r = 0; r < R; r++) {
    const f = clamp(rows - r);
    if (f <= 0.001) continue;
    const slots: [number, number][] = [];
    if (r % 2 === 0) for (let i = 0; i < cols; i++) slots.push([-L / 2 + BW / 2 + i * BW, 1]);
    else {
      slots.push([-L / 2 + BW / 4, 0.5]);
      for (let i = 0; i < cols - 1; i++) slots.push([-L / 2 + BW + i * BW, 1]);
      slots.push([L / 2 - BW / 4, 0.5]);
    }
    let rowFalling = false;
    slots.forEach(([x, w], i) => {
      const rnd = rng(seed * 1000 + r * 37 + i * 7 + 3);
      const mi = Math.floor(rnd() * BRICK_MATS.length);
      const y0 = BH * (r + 0.5);
      const te = fall ? fall(r, i) : undefined;
      let p: V3 = [x, y0, 0];
      let rot: V3 = [0, 0, 0];
      let s = f;
      if (te !== undefined && t >= te) {
        rowFalling = true;
        const vx = (rnd() - 0.5) * 3.2;
        const vz = (rnd() - 0.5) * 1.4;
        const vy = 0.8 + rnd() * 1.2;
        const g = 16;
        const land = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, y0 - 0.25))) / g;
        const dt = Math.min(t - te, land);
        p = [x + vx * dt, Math.max(0.25, y0 + vy * dt - 0.5 * g * dt * dt), vz * dt];
        const sp = 4 + rnd() * 5;
        rot = [dt * sp * (rnd() - 0.5), dt * sp * (rnd() - 0.5), dt * sp * (rnd() > 0.5 ? 1 : -1)];
        const age = t - te;
        s = age < 1.0 ? 1 : Math.max(0, 1 - (age - 1.0) / 0.3);
        if (s <= 0.001) return;
      }
      items.push(<mesh key={r + '_' + i} geometry={BRICK} material={BRICK_MATS[mi]} position={p} rotation={rot} scale={[w * s, s, s]} castShadow receiveShadow />);
    });
    if (coreOpen && f >= 0.999 && !rowFalling) core = r + 1;
    else coreOpen = false;
  }
  return (
    <group position={pos} rotation-y={rotY}>
      {core > 0 && <mesh geometry={CORE} material={CORE_MAT} position={[0, (core * BH) / 2, 0]} scale={[L - 0.08, core * BH - 0.04, BD * 0.7]} castShadow receiveShadow />}
      {items}
    </group>
  );
};

const Box: React.FC<{p: V3; s: V3; c: string}> = ({p, s, c}) => (
  <mesh position={p} scale={s} castShadow receiveShadow>
    <boxGeometry args={[1, 1, 1]} />
    <meshStandardMaterial color={c} roughness={0.7} />
  </mesh>
);

// ---------- 1. hook: Sam and Ben stay mad, a wall grows between them ----------
const HZ = -80;
const hook = (t: number): Shot => {
  const turn = kf(t, [[1.7, 0], [2.2, 1]]);
  const rows = step(t, 3.52, 0, 3, 0.35) + step(t, 3.9, 0, 7, 0.7);
  const argue = (seed: number): Pose => ({
    bob: Math.abs(Math.sin(t * 9 + seed)) * 0.1,
    armR: [-1.45 + 0.18 * Math.sin(t * 12 + seed), 0, 0],
    armL: [-0.3, 0, -0.35],
  });
  return {
    cam: {pos: [-5.2, 6.6, HZ + 19.5 - 0.4 * t], look: [0.4, 2.7, HZ - 0.5]},
    focus: [0, 0, HZ],
    node: (
      <>
        <Blocky
          look={CAST.sam}
          pos={[-1.85, 0, HZ + 0.6]}
          rotY={mix(PI / 2 - 0.45, -0.55, turn)}
          scale={1.0}
          pose={turn < 0.5 ? argue(0) : {...crossed(t), headTurn: -0.3 * turn}}
          expr={expr(t, [[0, 'mean'], [3.6, 'shock'], [4.2, 'mean']])}
        />
        <Blocky
          look={CAST.ben}
          pos={[1.85, 0, HZ + 0.6]}
          rotY={mix(-PI / 2 + 0.45, 0.55, turn)}
          scale={1.0}
          pose={turn < 0.5 ? argue(1.3) : {...crossed(t, 1), headTurn: 0.3 * turn}}
          expr={expr(t, [[0, 'mean'], [3.6, 'shock'], [4.2, 'mean']])}
        />
        <Wall t={t} pos={[0, 0, HZ - 1.4]} rotY={PI / 2} cols={6} rows={rows} seed={2} />
      </>
    ),
  };
};

// ---------- 2. Mia and Zoe, best friends ----------
const friends = (t: number): Shot => {
  const v = 1.2;
  const z = -12 + v * t;
  const hi = kf(t, [[2.85, 0], [3.12, 1], [3.6, 1], [3.95, 0]]);
  return {
    cam: {pos: [0.8, 4.0, z + 16], look: [0, 2.8, z]},
    focus: [0, 0, z],
    node: (
      <>
        <Blocky look={CAST.mia} pos={[-1.25, 0, z]} scale={0.9} pose={{...walkPose(t, v, 0.9, 1 - hi * 0.6), armR: [-2.85 * hi, 0, 0], headTurn: 0.3}} expr="grin" />
        <Blocky look={CAST.zoe} pos={[1.25, 0, z - 0.15]} scale={0.85} pose={{...walkPose(t + 0.35, v, 0.85, 1 - hi * 0.6), armL: [-2.85 * hi, 0, 0], headTurn: -0.3}} expr="grin" />
        <Blocky look={CAST.sam} pos={[-1.6, 0, z - 10]} scale={1.0} pose={walkPose(t + 0.7, v, 1)} />
        <Blocky look={CAST.ben} pos={[1.7, 0, z - 12.5]} scale={1.0} pose={walkPose(t + 1.1, v, 1)} />
      </>
    ),
  };
};

// ---------- 3. a silly fight about a race ----------
const FZ = -31;
const raceZ = (t: number) => {
  if (t < 1.2) return FZ - 7 + 5 * t;
  const d = Math.min(t - 1.2, 0.5);
  return FZ - 1 + 5 * (d - d * d);
};
const FinishLine: React.FC<{z: number}> = ({z}) => (
  <>
    {Array.from({length: 26}, (_, i) => {
      const col = i % 13;
      const row = Math.floor(i / 13);
      return <Box key={i} p={[-3.12 + 0.48 * col + 0.24, 0.09, z + row * 0.48]} s={[0.48, 0.04, 0.48]} c={(col + row) % 2 ? '#1d1d1f' : '#ffffff'} />;
    })}
    <Box p={[-3.4, 1.4, z + 0.24]} s={[0.2, 2.8, 0.2]} c="#ffffff" />
    <Box p={[3.4, 1.4, z + 0.24]} s={[0.2, 2.8, 0.2]} c="#ffffff" />
    <Box p={[-3.1, 2.55, z + 0.24]} s={[0.6, 0.4, 0.06]} c="#ff3b3b" />
    <Box p={[3.1, 2.55, z + 0.24]} s={[0.6, 0.4, 0.06]} c="#ff3b3b" />
  </>
);
const fight = (t: number): Shot => {
  const z = raceZ(t);
  const amp = 1.3 * clamp((1.75 - t) / 0.55);
  const turn = kf(t, [[1.65, 0], [2.0, 1]]);
  const arguing = t > 1.95;
  const lean = 0.18 * clamp((1.6 - t) / 0.4);
  const mad = (seed: number, side: 'L' | 'R'): Pose => {
    const p: Pose = {bob: Math.abs(Math.sin(t * 9 + seed)) * 0.1, headNod: -0.05};
    const point: [number, number, number] = [-1.45 + 0.2 * Math.sin(t * 12 + seed), 0, 0];
    if (side === 'R') p.armR = point;
    else p.armL = point;
    return p;
  };
  return {
    cam: {pos: [1.2, 4.2, FZ + 15.5 - 0.4 * t], look: [0, 2.4, FZ - 1.5]},
    focus: [0, 0, FZ],
    node: (
      <>
        <FinishLine z={FZ - 1.5} />
        <Blocky
          look={CAST.mia}
          pos={[-1.4, 0, z]}
          rotY={turn * (PI / 2 - 0.45)}
          scale={0.9}
          pose={arguing ? mad(0, 'R') : {...walkPose(t, 5, 0.9, amp), lean}}
          expr={expr(t, [[0, 'grin'], [1.95, 'mean']])}
        />
        <Blocky
          look={CAST.zoe}
          pos={[1.4, 0, z + 0.1]}
          rotY={-turn * (PI / 2 - 0.45)}
          scale={0.85}
          pose={arguing ? mad(1.4, 'L') : {...walkPose(t + 0.2, 5, 0.85, amp), lean}}
          expr={expr(t, [[0, 'grin'], [2.05, 'mean']])}
        />
      </>
    ),
  };
};

// ---------- 4. nobody said sorry: a little wall ----------
const WZ = -40;
const WALL_A: V3 = [0, 0, WZ - 1];
const wall1 = (t: number): Shot => {
  const turn = kf(t, [[0.85, 0], [1.3, 1]]);
  const rows = step(t, 2.3, 0, 3, 0.4);
  const shocked = t > 2.4 && t < 3.1;
  return {
    cam: {pos: [-6.5, 6.0, WZ + 15.5 - 0.3 * t], look: [0, 2.2, WZ + 0.2]},
    focus: [0, 0, WZ],
    node: (
      <>
        <Blocky
          look={CAST.mia}
          pos={[-1.75, 0, WZ + 0.6]}
          rotY={mix(PI / 2 - 0.5, -0.55, turn)}
          scale={0.9}
          pose={turn < 0.5 ? {...idle(t), bob: Math.abs(Math.sin(t * 9)) * 0.08, armR: [-1.4, 0, 0]} : {...crossed(t), headTurn: -0.3 * turn, headNod: -0.12}}
          expr={shocked ? 'shock' : 'mean'}
        />
        <Blocky
          look={CAST.zoe}
          pos={[1.75, 0, WZ + 0.6]}
          rotY={mix(-PI / 2 + 0.5, 0.55, turn)}
          scale={0.85}
          pose={turn < 0.5 ? {...idle(t, 1), bob: Math.abs(Math.sin(t * 9 + 1)) * 0.08, armL: [-1.4, 0, 0]} : {...crossed(t, 1), headTurn: 0.3 * turn, headNod: -0.12}}
          expr={shocked ? 'shock' : 'mean'}
        />
        <Wall t={t} pos={WALL_A} rotY={PI / 2} cols={6} rows={rows} seed={3} />
      </>
    ),
  };
};

// ---------- 5. the longer they stayed mad, the taller it grew ----------
const taller = (t: number): Shot => {
  const rows = 3 + step(t, 0.9, 0, 2.5, 0.4) + step(t, 1.9, 0, 2.5, 0.4) + step(t, 2.6, 0, 3, 0.45);
  return {
    cam: {pos: kf3(t, [[0, [-6.5, 6.0, WZ + 15.2]], [3.8, [-8.0, 7.6, WZ + 18.5]]]), look: [0, 2.9, WZ + 0.2]},
    focus: [0, 0, WZ],
    node: (
      <>
        <Blocky look={CAST.mia} pos={[-1.75, 0, WZ + 0.6]} rotY={-0.55} scale={0.9} pose={{...crossed(t), headTurn: -0.3, headNod: t > 2.8 ? 0.2 : -0.12}} expr={t > 2.8 ? 'sad' : 'mean'} />
        <Blocky look={CAST.zoe} pos={[1.75, 0, WZ + 0.6]} rotY={0.55} scale={0.85} pose={{...crossed(t, 1), headTurn: 0.3, headNod: t > 2.9 ? 0.2 : -0.12}} expr={t > 2.9 ? 'sad' : 'mean'} />
        <Wall t={t} pos={WALL_A} rotY={PI / 2} cols={6} rows={rows} seed={3} />
      </>
    ),
  };
};

// ---------- lunch area set: the wall splits the picnic table ----------
const O = LUNCH;
const WALL_L = add(O, [0, 0, 5]);
const MIA_L = add(O, [-3.75, 0, 5]);
const ZOE_L = add(O, [3.75, 0, 5]);
const lunchBoxes = (
  <>
    <Box p={add(O, [-2.5, 2.72, 5])} s={[0.9, 0.5, 0.7]} c="#ff7fb0" />
    <Box p={add(O, [2.5, 2.72, 5])} s={[0.9, 0.5, 0.7]} c="#4ccf6a" />
  </>
);
const fullWall = (t: number, fall?: FallFn) => <Wall t={t} pos={WALL_L} rotY={PI / 2} cols={8} rows={12} fall={fall} seed={5} />;

// ---------- 6. lunch: they both ate alone ----------
const lunch = (t: number): Shot => ({
  cam: {pos: add(O, [7.0 - 0.2 * t, 12.0 - 0.3 * t, 21.0 - 0.3 * t]), look: add(O, [0, 2.4, 5])},
  focus: add(O, [0, 0, 5]),
  node: (
    <>
      <Blocky look={CAST.mia} pos={MIA_L} rotY={0.75} scale={0.9} pose={{...idle(t), headNod: 0.32}} expr="sad" />
      <Blocky look={CAST.zoe} pos={ZOE_L} rotY={-0.35} scale={0.85} pose={{...idle(t, 1), headNod: 0.32}} expr="sad" />
      <Blocky look={CAST.sam} pos={add(O, [-2.4, 0, -4.6])} rotY={0.5} scale={1.0} pose={laugh(t)} expr="laugh" />
      <Blocky look={CAST.ben} pos={add(O, [-0.4, 0, -4.2])} rotY={-0.5} scale={1.0} pose={laugh(t, 1)} expr="laugh" />
      {lunchBoxes}
      {fullWall(t)}
    </>
  ),
});

// ---------- 7. Leo asks ----------
const leo = (t: number): Shot => {
  const w = clamp(t / 1.0);
  const leoPos: V3 = add(O, [mix(-8.6, -5.75, w), 0, mix(1.4, 5.3, w)]);
  const miaTurn = kf(t, [[0.6, 0], [1.1, 1]]);
  return {
    cam: {pos: add(O, [-6.2, 5.2, 18.2 - 0.3 * t]), look: add(O, [-3.3, 2.8, 5.0])},
    focus: add(O, [-3, 0, 5]),
    node: (
      <>
        <Blocky
          look={CAST.leo}
          pos={leoPos}
          rotY={t < 1.0 ? Math.atan2(2.85, 3.9) : mix(Math.atan2(2.85, 3.9), 0.75, clamp((t - 1.0) / 0.3))}
          scale={0.85}
          pose={t < 1.0 ? walkPose(t, 4.8, 0.85) : {...idle(t), headTilt: 0.12, armL: [-0.5, 0, -0.3]}}
          expr="smile"
        />
        <Blocky
          look={CAST.mia}
          pos={MIA_L}
          rotY={mix(0.75, -0.75, miaTurn)}
          scale={0.9}
          pose={{...idle(t), headNod: mix(0.32, 0.1, miaTurn)}}
          expr="sad"
        />
        {lunchBoxes}
        {fullWall(t)}
      </>
    ),
  };
};

// ---------- 8. she just missed her best friend ----------
const missed = (t: number): Shot => {
  const look = kf(t, [[1.1, 0], [1.6, 1]]);
  return {
    cam: {pos: add(O, [-4.2, 4.6, 14.2 - 0.3 * t]), look: add(O, [-3.3, 3.5, 5.0])},
    focus: add(O, [-3, 0, 5]),
    node: (
      <>
        <Blocky look={CAST.leo} pos={add(O, [-5.75, 0, 5.3])} rotY={PI / 2 - 0.35} scale={0.85} pose={{...idle(t), headTilt: 0.12, headNod: 0.1}} expr="sad" />
        <Blocky
          look={CAST.mia}
          pos={MIA_L}
          rotY={mix(-PI / 2 + 0.35, 0.15, look)}
          scale={0.9}
          pose={{...idle(t), headNod: mix(0.38, 0.05, look), headTurn: 0.5 * look}}
          expr="sad"
        />
        {lunchBoxes}
        {fullWall(t)}
      </>
    ),
  };
};

// ---------- 9. knock knock: "Zoe, I'm sorry." ----------
const MIA_K: V3 = add(O, [-3.1, 0, 8.4]);
const ZOE_K: V3 = add(O, [3.0, 0, 8.4]);
const knockFall = (tKnock: number): FallFn => (r, c) => (r === 11 ? tKnock + c * 0.04 : undefined);
const knock = (t: number): Shot => {
  const w = clamp(t / 0.4);
  const pos: V3 = [mix(MIA_K[0] - 1.4, MIA_K[0], w), 0, MIA_K[2]];
  const knocking = t > 0.42 && t < 1.45;
  const reach = kf(t, [[0.25, 0], [0.42, 1], [1.5, 1], [1.85, 0.25]]);
  const tap = knocking ? 0.22 * Math.max(0, Math.sin((t - 0.42) * 15)) : 0;
  return {
    cam: {pos: add(O, [-3.8, 4.8, 21.0 - 0.4 * t]), look: add(O, [-1.7, 3.2, 7.8])},
    focus: add(O, [0, 0, 7]),
    node: (
      <>
        <Blocky
          look={CAST.mia}
          pos={pos}
          rotY={0.35}
          scale={0.9}
          pose={{...(t < 0.4 ? walkPose(t, 3.5, 0.9) : idle(t)), armR: [-0.25 * reach, 0, 1.3 * reach - tap], headTurn: t > 2.6 ? 0.25 : 0.65, headNod: t > 2.65 ? -0.3 : 0.12}}
          expr={expr(t, [[0, 'sad'], [2.62, 'shock'], [3.2, 'smile']])}
        />
        {lunchBoxes}
        {fullWall(t, knockFall(2.56))}
      </>
    ),
  };
};

// ---------- 10. "I'm sorry too!" ----------
const tooFall: FallFn = (r, c) => {
  if (r === 11) return -10; // already fell
  if (r === 10) return 2.62 + c * 0.03;
  if (r === 9) return 2.86 + c * 0.03;
  if (r === 8) return 3.1 + c * 0.03;
  return undefined;
};
const too = (t: number): Shot => {
  const reach = kf(t, [[0.4, 0], [0.8, 1]]);
  return {
    cam: {pos: add(O, [3.8, 4.8, 21.0 - 0.4 * t]), look: add(O, [1.7, 3.2, 7.8])},
    focus: add(O, [0, 0, 7]),
    node: (
      <>
        <Blocky
          look={CAST.zoe}
          pos={ZOE_K}
          rotY={-0.35}
          scale={0.85}
          pose={{...idle(t, 1), armL: [-0.25 * reach, 0, -1.3 * reach], headTurn: t > 2.5 ? -0.3 : -0.65, headNod: t > 2.5 ? -0.25 : 0.2}}
          expr={expr(t, [[0, 'sad'], [2.5, 'grin']])}
        />
        <Blocky look={CAST.mia} pos={MIA_K} rotY={0.35} scale={0.9} pose={{...idle(t), headNod: -0.3, headTurn: 0.25}} expr={expr(t, [[0, 'shock'], [3.2, 'grin']])} />
        {lunchBoxes}
        {fullWall(t, tooFall)}
      </>
    ),
  };
};

// ---------- 11. the whole wall came tumbling down ----------
const crumbleFall: FallFn = (r, c) => {
  if (r >= 8) return -10;
  return 0.5 + (7 - r) * 0.07 + c * 0.02;
};
const crumble = (t: number): Shot => ({
  cam: {pos: add(O, [-6.4, 7.8, 24.0 - 0.4 * t]), look: add(O, [0.3, 2.6, 6.5])},
  focus: add(O, [0, 0, 7]),
  node: (
    <>
      <Blocky look={CAST.mia} pos={MIA_K} rotY={0.6} scale={0.9} pose={{...idle(t), headNod: t > 1.3 ? 0 : -0.25, headTurn: 0.3}} expr={expr(t, [[0, 'shock'], [1.4, 'grin']])} />
      <Blocky look={CAST.zoe} pos={ZOE_K} rotY={-0.6} scale={0.85} pose={{...idle(t, 1), headNod: t > 1.3 ? 0 : -0.25, headTurn: -0.3}} expr={expr(t, [[0, 'shock'], [1.4, 'grin']])} />
      {lunchBoxes}
      {fullWall(t, crumbleFall)}
    </>
  ),
});

// ---------- 12. hug ----------
const hug = (t: number): Shot => {
  const w = kf(t, [[0, 0], [0.42, 1]]);
  const mp: V3 = [mix(MIA_K[0], O[0] - 0.8, w), 0, MIA_K[2]];
  const zp: V3 = [mix(ZOE_K[0], O[0] + 0.76, w), 0, ZOE_K[2]];
  const lb = t > 1.0 ? Math.abs(Math.sin(t * 13)) * 0.12 : 0;
  const arms = (k: number): Pose => ({armL: [-1.4 * k, 0, 0.45 * k], armR: [-1.4 * k, 0, -0.45 * k]});
  const cheer = (seed: number): Pose => ({bob: Math.abs(Math.sin(t * 10 + seed)) * 0.15, armL: [-2.8, 0, -0.35], armR: [-2.8, 0, 0.35]});
  return {
    cam: {pos: add(O, [0.4, 5.4, 23.5 - 0.5 * t]), look: add(O, [0, 3.0, 8.6])},
    focus: add(O, [0, 0, 8]),
    node: (
      <>
        <Blocky look={CAST.mia} pos={mp} rotY={mix(0.6, PI / 2 - 0.3, w)} scale={0.9} pose={{...(t < 0.42 ? walkPose(t, 5, 0.9) : {}), ...arms(w), bob: lb, headNod: t > 1.0 ? -0.15 : 0}} expr={expr(t, [[0, 'grin'], [1.05, 'laugh']])} />
        <Blocky look={CAST.zoe} pos={zp} rotY={mix(-0.6, -PI / 2 + 0.3, w)} scale={0.85} pose={{...(t < 0.42 ? walkPose(t + 0.3, 5, 0.85) : {}), ...arms(w), bob: lb, headNod: t > 1.0 ? -0.15 : 0}} expr={expr(t, [[0, 'grin'], [1.05, 'laugh']])} />
        <Blocky look={CAST.leo} pos={add(O, [-3.0, 0, 6.9])} rotY={0.35} scale={0.85} pose={cheer(0)} expr="grin" />
        <Blocky look={CAST.sam} pos={add(O, [3.1, 0, 6.7])} rotY={-0.35} scale={1.0} pose={cheer(1.2)} expr="grin" />
        <Burst t={t} te={0.42} pos={[O[0], 0, MIA_K[2]]} scale={0.9} kind="grow" />
        {lunchBoxes}
      </>
    ),
  };
};

// ---------- 13. ending ----------
const end = (t: number): Shot => {
  const v = 1.4;
  const zc = -66 + v * t;
  return {
    cam: {pos: [1.0, 4.6, zc + 16.5], look: [0, 3.0, zc]},
    focus: [0, 0, zc],
    node: (
      <>
        <Blocky look={CAST.mia} pos={[-1.15, 0, zc]} scale={0.9} pose={{...walkPose(t, v, 0.9), headTurn: 0.3}} expr="grin" />
        <Blocky look={CAST.zoe} pos={[1.15, 0, zc + 0.1]} scale={0.85} pose={{...walkPose(t + 0.3, v, 0.85), headTurn: -0.3}} expr="grin" />
        <Blocky look={CAST.leo} pos={[-1.6, 0, zc - 6]} scale={0.85} pose={walkPose(t + 0.6, v, 0.85)} expr="grin" />
        <Blocky look={CAST.sam} pos={[0.2, 0, zc - 9]} scale={1.0} pose={{...walkPose(t + 0.9, v, 1), headTurn: 0.3}} expr="grin" />
        <Blocky look={CAST.ben} pos={[2.4, 0, zc - 9.3]} scale={1.0} pose={{...walkPose(t + 1.2, v, 1), headTurn: -0.3}} expr="grin" />
      </>
    ),
  };
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, friends, fight, wall1, taller, lunch, leo, missed, knock, too, crumble, hug, end};
