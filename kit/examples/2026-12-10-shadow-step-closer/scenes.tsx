import React from 'react';
import {Blocky, CAST, Expr, Pose} from './Blocky';
import {add, clamp, kf, kf3, V3} from './util';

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
const expr = (t: number, keys: [number, Expr][]): Expr => {
  let e = keys[0][1];
  for (const [k, v] of keys) if (t >= k) e = v;
  return e;
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const snap = (x: number) => 1 - Math.pow(1 - x, 3);

/** the shadow's distance behind Max: holds still, then lurches one step at each given time */
const lurchD = (t: number, d0: number, steps: [number, number][]) => {
  let d = d0;
  for (const [te, d1] of steps) d = t <= te ? d : t >= te + 0.2 ? d1 : mix(d, d1, snap((t - te) / 0.2));
  return d;
};
/** one big step: a leg swings and the body leans, only while lurching */
const lurchPose = (t: number, steps: number[], back = false): Pose => {
  for (const te of steps) {
    const k = (t - te) / 0.32;
    if (k >= 0 && k <= 1) {
      const s = Math.sin(k * PI);
      return {legL: (back ? 0.6 : -0.6) * s, legR: (back ? -0.4 : 0.4) * s, lean: (back ? -0.18 : 0.22) * s, armL: [0.2 * s, 0, -0.15], armR: [-0.2 * s, 0, 0.15]};
    }
  }
  return {bob: Math.sin(t * 1.7) * 0.025, armL: [0, 0, -0.12], armR: [0, 0, 0.12]};
};
const Shade: React.FC<{pos: V3; t: number; steps?: number[]; back?: boolean; e?: Expr; scale?: number; rotY?: number; lean?: number}> = ({pos, t, steps = [], back, e = 'smile', scale = 1.4, rotY = 0, lean}) => {
  const p = lurchPose(t, steps, back);
  return <Blocky look={CAST.shade} pos={pos} rotY={rotY} scale={scale} pose={lean !== undefined ? {...p, lean: (p.lean ?? 0) + lean} : p} expr={e} />;
};

// ---------- 1. hook: Max walks home, something follows ----------
const Z1 = -40;
const hook = (t: number): Shot => {
  const zM = Z1 - 4 + 0.9 * t;
  const d = lurchD(t, 4.3, [[3.72, 2.6]]);
  return {
    cam: {pos: [2.4, 5.4, zM + 16.5 - 0.5 * t], look: [-0.4, 4.0, zM - 2.0]},
    focus: [0, 0, zM - 2],
    node: (
      <>
        <Blocky
          look={CAST.max}
          pos={[0.5, 0, zM]}
          scale={1.0}
          pose={{...walkPose(t, 0.9, 1), headTurn: t > 3.9 ? kf(t, [[3.9, 0], [4.2, -0.55]]) : Math.sin(t * 1.6) * 0.15}}
          expr={expr(t, [[0, 'sus'], [3.85, 'scared']])}
        />
        <Shade pos={[-1.7, 0, zM - d]} t={t} steps={[3.72]} rotY={0.1} />
      </>
    ),
  };
};

// ---------- 2. snacks ----------
const Z2 = -70;
const snacks = (t: number): Shot => {
  const turn = kf(t, [[1.75, 0], [2.1, 1]]);
  const d = lurchD(t, 4.2, [[2.27, 2.7]]);
  return {
    cam: {pos: [1.2, 5.3, Z2 + 18 - 0.4 * t], look: [-0.3, 3.9, Z2 - 1.0]},
    focus: [0, 0, Z2],
    node: (
      <>
        <Blocky
          look={CAST.max}
          pos={[-1.0, 0, Z2 + 0.4]}
          rotY={mix(0.45, -0.55, turn)}
          scale={1.0}
          pose={{...idle(t), armL: [mix(-0.5, -1.0, turn), 0, 0.25 * turn], headNod: -0.05}}
          boxL
          expr={expr(t, [[0, 'smile'], [1.8, 'smug'], [2.45, 'shock']])}
        />
        <Blocky
          look={CAST.ben}
          pos={[2.0, 0, Z2 + 0.9]}
          rotY={-0.75}
          scale={1.0}
          pose={{...idle(t, 1), armL: [kf(t, [[0.3, 0], [0.7, -1.2], [1.9, -1.2], [2.3, -0.1]]), 0, 0], headNod: t > 2.0 ? 0.3 : 0}}
          expr={expr(t, [[0, 'smile'], [1.95, 'sad']])}
        />
        <Shade pos={[-3.1, 0, Z2 + 0.4 - d]} t={t} steps={[2.27]} rotY={0.2} />
      </>
    ),
  };
};

// ---------- 3. Gran's bags ----------
const Z3 = -96;
const gran = (t: number): Shot => {
  const zM = Z3 - 3.2 + 1.3 * t;
  const d = lurchD(t, 4.6, [[2.48, 3.0]]);
  const stumble = kf(t, [[1.4, 0], [1.6, 0.16], [2.0, 0]]);
  return {
    cam: {pos: [1.0, 5.2, Z3 + 17.5 - 0.3 * t], look: [-0.5, 3.8, Z3 - 1.0]},
    focus: [0, 0, Z3],
    node: (
      <>
        <Blocky
          look={CAST.gran}
          pos={[1.7, 0, Z3 + 0.25 * t]}
          scale={0.95}
          pose={{...walkPose(t, 0.5, 0.95, 0.35), lean: 0.1 + stumble, roll: stumble * 0.6, headNod: 0.12, headTurn: t > 1.0 ? -0.35 : 0}}
          expr={t > 1.0 ? 'sad' : 'tired'}
          bags
        />
        <Blocky
          look={CAST.max}
          pos={[-1.5, 0, zM]}
          scale={1.0}
          pose={{...walkPose(t, 1.3, 1), headTurn: t < 2.4 ? -0.35 : kf(t, [[2.6, -0.35], [2.9, 0.4]])}}
          expr={expr(t, [[0, 'smug'], [2.7, 'scared']])}
        />
        <Shade pos={[-3.4, 0, zM - d]} t={t} steps={[2.48]} rotY={0.15} />
      </>
    ),
  };
};

// ---------- 4. step, step, step ----------
const Z4 = -122;
const STEPS4 = [1.26, 1.64, 1.99];
const stepsZ = (t: number) => Z4 + 0.6 * Math.min(t, 2.0);
const steps = (t: number): Shot => {
  const zM = stepsZ(t);
  const d = lurchD(t, 5.4, [[1.26, 4.0], [1.64, 2.8], [1.99, 1.7]]);
  return {
    cam: {pos: [2.0, 5.8, zM + 12.5 - 0.5 * t], look: [-0.5, 4.8, zM - 2.0]},
    focus: [0, 0, zM - 2],
    node: (
      <>
        <Blocky
          look={CAST.max}
          pos={[0.4, 0, zM]}
          scale={1.0}
          pose={{...(t < 2.0 ? walkPose(t, 0.6, 1, 0.6) : idle(t)), headTurn: Math.sin(t * 3) * 0.2, armL: [-0.3, 0, -0.2], armR: [-0.3, 0, 0.2]}}
          expr={expr(t, [[0, 'sus'], [1.3, 'scared']])}
        />
        <Shade pos={[-1.5, 0, zM - d]} t={t} steps={STEPS4} rotY={0.12} />
      </>
    ),
  };
};

// ---------- 5. by midnight, right behind him ----------
const ZM5 = stepsZ(9);
const midnight = (t: number): Shot => {
  const shake = Math.sin(t * 40) * 0.03;
  const leanIn = kf(t, [[1.2, 0.05], [1.5, 0.22]]);
  return {
    cam: {pos: kf3(t, [[0, [3.4, 5.6, ZM5 + 9.0]], [2.8, [2.6, 5.5, ZM5 + 7.6]]]), look: [-0.4, 4.7, ZM5 - 0.6]},
    focus: [0, 0, ZM5],
    node: (
      <>
        <Blocky
          look={CAST.max}
          pos={[-0.2 + shake, 0, ZM5]}
          scale={1.0}
          pose={{armL: [-0.15, 0, -0.1], armR: [-0.15, 0, 0.1], headTurn: kf(t, [[0.9, 0], [1.4, -0.35]]), headNod: -0.08}}
          expr="scared"
        />
        <Shade pos={[-1.0, 0, ZM5 - 1.35]} t={t} scale={1.28} rotY={0.18} lean={leanIn} e={t > 1.28 ? 'creepy' : 'smile'} />
      </>
    ),
  };
};

// ---------- 6. Max carries every bag ----------
const back = (t: number): Shot => {
  const v = 1.1;
  const zc = Z3 - 2 + v * t;
  return {
    cam: {pos: [0.3, 4.8, zc + 14.5], look: [0, 3.6, zc - 2.0]},
    focus: [0, 0, zc - 2],
    node: (
      <>
        <Blocky look={CAST.max} pos={[-1.7, 0, zc]} scale={1.0} pose={walkPose(t, v, 1, 0.9)} expr="grin" bags />
        <Blocky look={CAST.gran} pos={[1.75, 0, zc - 0.3]} scale={0.95} pose={{...walkPose(t + 0.4, v, 0.95, 0.45), headTurn: -0.35, headNod: 0.12}} expr="smile" />
        <Shade pos={[0.1, 0, Z3 - 10]} t={t} />
      </>
    ),
  };
};

// ---------- 7. one big step back ----------
const ZC7 = Z3 - 2 + 1.1 * 3.33;
const stepback = (t: number): Shot => {
  const d = lurchD(t, 7.5, [[1.5, 10.5]]);
  const look = kf(t, [[0.3, 0], [0.8, 1]]);
  return {
    cam: {pos: [0.3, 5.0, ZC7 + 13.5 - 0.3 * t], look: [0, 3.9, ZC7 - 4.0]},
    focus: [0, 0, ZC7 - 4],
    node: (
      <>
        <Blocky
          look={CAST.max}
          pos={[-1.7, 0, ZC7]}
          rotY={0.35 * look}
          scale={1.0}
          pose={{...idle(t), headTurn: 0.55 * look}}
          bags
          expr={expr(t, [[0, 'scared'], [1.9, 'grin']])}
        />
        <Blocky look={CAST.gran} pos={[1.75, 0, ZC7 - 0.3]} scale={0.95} pose={{...idle(t, 1), headTurn: -0.35}} expr="smile" />
        <Shade pos={[0.1, 0, ZC7 - d]} t={t} steps={[1.5]} back />
      </>
    ),
  };
};

// ---------- 8. ...and it's still waiting ----------
const SH8: V3 = [2.4, 0, Z3 - 12.8];
const twist = (t: number): Shot => {
  const zM = Z3 + 3 + 0.8 * t;
  const e = snap(clamp((t - 2.25) / 0.55));
  const far = {pos: [0.9, 4.1, zM + 12.0] as V3, look: [0.2, 3.3, zM - 2] as V3};
  const near = {pos: add(SH8, [0.3, 7.0, 8.2]), look: add(SH8, [0, 4.3, 0])};
  const m3 = (a: V3, b: V3): V3 => [mix(a[0], b[0], e), mix(a[1], b[1], e), mix(a[2], b[2], e)];
  return {
    cam: {pos: m3(far.pos, near.pos), look: m3(far.look, near.look)},
    focus: [1, 0, Z3 - 8],
    node: (
      <>
        <Blocky look={CAST.max} pos={[-1.5, 0, zM]} scale={1.0} pose={{...walkPose(t, 0.8, 1), headTurn: 0.15}} expr="smile" />
        <Shade pos={SH8} t={t} scale={1.25} e={t > 2.3 ? 'creepy' : 'smile'} />
      </>
    ),
  };
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, snacks, gran, steps, midnight, back, stepback, twist};
