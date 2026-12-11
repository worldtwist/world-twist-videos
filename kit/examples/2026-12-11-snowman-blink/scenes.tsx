import React from 'react';
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {Blocky, CAST, Expr, Pose} from './Blocky';
import {clamp, kf, kf3, rng, V3} from './util';

export interface Shot {
  cam: {pos: V3; look: V3; fov?: number};
  sky?: 'day' | 'dusk' | 'night'; // optional per-shot override of src/look.json
  focus: V3;
  node: React.ReactNode;
  dark?: number; // 0..1: every street lamp and window goes out, light dims
  black?: number; // 0..1: black frame over the picture (a blink)
}

const PI = Math.PI;
const walkPose = (t: number, speed: number, scale: number, amp = 1): Pose => ({
  walk: (t * speed * 2.3) / Math.max(0.5, scale),
  walkAmp: amp,
});
const runPose = (t: number, speed: number, scale: number): Pose => ({...walkPose(t, speed, scale, 1.3), lean: 0.16});
const idle = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.03, headTilt: Math.sin(t * 1.3 + seed) * 0.04});
const shiver = (t: number, seed = 0): Pose => ({bob: Math.sin(t * 2.2 + seed) * 0.02, headTilt: Math.sin(t * 23 + seed) * 0.025, armL: [-0.35, 0, -0.25], armR: [-0.35, 0, 0.25]});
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
const mix3 = (a: V3, b: V3, k: number): V3 => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
/** rotY that makes a character / snowman at `a` face the point `b` */
const faceTo = (a: V3, b: V3) => Math.atan2(b[0] - a[0], b[2] - a[2]);
/** value that is `a` before te and `b` after (an instant jump: the snowman never moves while you watch) */
const jump = <T,>(t: number, te: number, a: T, b: T) => (t < te ? a : b);

// ---------------------------------------------------------------- snow: ground cover + falling flakes
const canvasTex = (draw: (g: CanvasRenderingContext2D) => void, size = 64) => {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const flakeTex = canvasTex((g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.75)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
});
const flakeMat = new THREE.SpriteMaterial({map: flakeTex, transparent: true, depthWrite: false, opacity: 0.95});
const groundSnow = new THREE.MeshStandardMaterial({color: '#e9eff9', roughness: 0.93});
const SnowGround: React.FC = () => (
  <mesh rotation-x={-PI / 2} position={[0, 0.02, -40]} receiveShadow material={groundSnow}>
    <planeGeometry args={[420, 420]} />
  </mesh>
);
const Snowfall: React.FC<{t: number; at: V3; n?: number; w?: number}> = ({t, at, n = 320, w = 13}) => {
  const r = rng(4242);
  const items: React.ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = at[0] + (r() - 0.5) * 2 * w;
    const z0 = at[2] + (r() - 0.5) * 2 * w;
    const y0 = r() * 13;
    const sp = 0.7 + r() * 0.8;
    const s = 0.07 + r() * 0.1;
    const y = (((y0 - t * sp) % 13) + 13) % 13;
    items.push(<sprite key={i} material={flakeMat} position={[x0 + Math.sin(t * 0.8 + i) * 0.35, y, z0 + Math.cos(t * 0.6 + i * 1.3) * 0.2]} scale={[s, s, 1]} />);
  }
  return <>{items}</>;
};
/** adds snow on the ground and falling flakes between the camera and what it looks at */
const snowy = (s: Shot, t: number, n = 320): Shot => {
  const mid = mix3(s.cam.pos, s.cam.look, 0.45);
  return {
    ...s,
    node: (
      <>
        <SnowGround />
        {n > 0 && <Snowfall t={t} at={mid} n={n} />}
        {s.node}
      </>
    ),
  };
};

// ---------------------------------------------------------------- the snowman
const snowMat = new THREE.MeshStandardMaterial({color: '#f3f6fc', roughness: 0.85});
const coalMat = new THREE.MeshStandardMaterial({color: '#141519', roughness: 0.45});
const carrotMat = new THREE.MeshStandardMaterial({color: '#ff7a1a', roughness: 0.55});
const stickMat = new THREE.MeshStandardMaterial({color: '#5b3a20', roughness: 0.9});
const frameMat = new THREE.MeshStandardMaterial({color: '#1b1b20', roughness: 0.3, metalness: 0.2});
const eyeGlowMat = new THREE.MeshBasicMaterial({color: '#7beaff'});
const eyeGlowTex = canvasTex((g) => {
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(170,245,255,1)');
  gr.addColorStop(0.25, 'rgba(60,200,255,0.6)');
  gr.addColorStop(1, 'rgba(30,140,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
}, 128);
const eyeGlowSprite = new THREE.SpriteMaterial({map: eyeGlowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false});
const GS = {
  rb: new RoundedBoxGeometry(1, 1, 1, 3, 0.17),
  box: new THREE.BoxGeometry(1, 1, 1),
  cone: new THREE.ConeGeometry(0.14, 0.72, 10).rotateX(PI / 2).translate(0, 0, 0.36),
};

interface SnowmanProps {
  pos: V3;
  rotY?: number;
  scale?: number;
  glow?: number; // 0 = coal eyes, 1 = glowing ice-blue eyes
  grin?: 'smile' | 'creepy';
  headTurn?: number;
  headTilt?: number;
  glasses?: boolean;
  arms?: number; // 0 = sticks down at the sides, 1 = reaching up
  light?: boolean;
}
const Snowman: React.FC<SnowmanProps> = ({pos, rotY = 0, scale = 1, glow = 0, grin = 'smile', headTurn = 0, headTilt = 0, glasses, arms = 0, light = true}) => {
  const lit = glow > 0.04;
  const mouth: V3[] = [];
  if (grin === 'smile') {
    for (let i = 0; i < 5; i++) {
      const x = -0.3 + i * 0.15;
      mouth.push([x, -0.32 + 0.1 * Math.pow(x / 0.3, 2), 0.1]);
    }
  } else {
    for (let i = 0; i < 9; i++) {
      const x = -0.56 + i * 0.14;
      mouth.push([x, -0.36 + 0.26 * Math.pow(x / 0.56, 2), 0.12]);
    }
  }
  return (
    <group position={pos} rotation-y={rotY} scale={scale}>
      <mesh geometry={GS.rb} material={snowMat} position={[0, 1.0, 0]} scale={[2.3, 2.0, 2.3]} castShadow receiveShadow />
      <mesh geometry={GS.rb} material={snowMat} position={[0, 2.72, 0]} scale={[1.75, 1.5, 1.75]} castShadow receiveShadow />
      {[3.12, 2.72, 2.32].map((y) => (
        <mesh key={y} geometry={GS.box} material={coalMat} position={[0, y, 0.88]} scale={[0.17, 0.17, 0.07]} />
      ))}
      {[-1, 1].map((sd) => (
        <group key={sd} position={[sd * 0.8, 3.0, 0]} rotation-z={sd * (-0.35 + arms * 0.95)}>
          <mesh geometry={GS.box} material={stickMat} position={[sd * 0.85, 0, 0]} scale={[1.7, 0.1, 0.1]} castShadow />
          <mesh geometry={GS.box} material={stickMat} position={[sd * 1.5, 0.15, 0]} rotation-z={sd * 0.9} scale={[0.5, 0.07, 0.07]} />
          <mesh geometry={GS.box} material={stickMat} position={[sd * 1.55, -0.12, 0]} rotation-z={-sd * 0.7} scale={[0.42, 0.07, 0.07]} />
        </group>
      ))}
      <group position={[0, 4.12, 0]} rotation={[0, headTurn, headTilt]}>
        <mesh geometry={GS.rb} material={snowMat} scale={[1.4, 1.28, 1.4]} castShadow receiveShadow />
        {[-0.3, 0.3].map((x) => (
          <group key={x}>
            <mesh geometry={GS.box} material={coalMat} position={[x, 0.16, 0.7]} scale={[0.3, 0.3, 0.06]} />
            {lit && <mesh geometry={GS.box} material={eyeGlowMat} position={[x, 0.16, 0.725]} scale={[0.15, 0.15, 0.05]} />}
            {lit && <sprite material={eyeGlowSprite} position={[x, 0.16, 0.8]} scale={[0.62 * glow, 0.62 * glow, 1]} />}
          </group>
        ))}
        <mesh geometry={GS.cone} material={carrotMat} position={[0, -0.05, 0.68]} />
        {mouth.map((p, i) => (
          <mesh key={i} geometry={GS.box} material={coalMat} position={[p[0], p[1], 0.7]} scale={[p[2], p[2], 0.06]} />
        ))}
        {glasses && (
          <group position={[0, 0.16, 0.76]}>
            {[-0.3, 0.3].map((x) => (
              <group key={x} position={[x, 0, 0]}>
                <mesh geometry={GS.box} material={frameMat} position={[0, 0.2, 0]} scale={[0.46, 0.06, 0.05]} />
                <mesh geometry={GS.box} material={frameMat} position={[0, -0.2, 0]} scale={[0.46, 0.06, 0.05]} />
                <mesh geometry={GS.box} material={frameMat} position={[-0.2, 0, 0]} scale={[0.06, 0.46, 0.05]} />
                <mesh geometry={GS.box} material={frameMat} position={[0.2, 0, 0]} scale={[0.06, 0.46, 0.05]} />
              </group>
            ))}
            <mesh geometry={GS.box} material={frameMat} position={[0, 0.05, 0]} scale={[0.2, 0.05, 0.05]} />
            {[-1, 1].map((sd) => (
              <mesh key={sd} geometry={GS.box} material={frameMat} position={[sd * 0.66, 0.12, -0.4]} scale={[0.05, 0.05, 0.8]} />
            ))}
          </group>
        )}
      </group>
      {light && lit && <pointLight position={[0, 3.2, 3.2]} color="#6fd0ff" intensity={16 * glow} distance={9} decay={2} />}
    </group>
  );
};

/** a little cloud of snow where the snowman lands after a jump */
const puffTex = canvasTex((g) => {
  const r = rng(9);
  for (let i = 0; i < 6; i++) {
    const x = 34 + r() * 60, y = 34 + r() * 60, rad = 24 + r() * 28;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.7)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, PI * 2);
    g.fill();
  }
}, 128);
const PUFFS = [0.9, 0.6, 0.3].map((o) => new THREE.SpriteMaterial({map: puffTex, color: '#f2f6ff', transparent: true, opacity: o, depthWrite: false}));
const SnowPuff: React.FC<{t: number; te: number; at: V3; s?: number}> = ({t, te, at, s = 1}) => {
  const dt = t - te;
  if (dt < 0 || dt > 0.75) return null;
  const k = dt / 0.75;
  const m = PUFFS[Math.min(2, Math.floor(k * 3))];
  return (
    <>
      {Array.from({length: 12}, (_, i) => {
        const a = (i / 12) * PI * 2;
        const rad = (1.3 + k * 1.6) * s;
        const sz = (1.1 + k * 0.9) * s;
        return <sprite key={i} material={m} position={[at[0] + Math.cos(a) * rad, (0.35 + k * 0.5) * s, at[2] + Math.sin(a) * rad]} scale={[sz * 1.5, sz, 1]} />;
      })}
    </>
  );
};

// ---------------------------------------------------------------- a door that opens and glows (house at z = -28, right side)
const HZ = -28;
const doorGlow = new THREE.MeshBasicMaterial({color: '#ffcf86'});
const doorPanel = new THREE.MeshStandardMaterial({color: '#8f2f3a', roughness: 0.6});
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

// ---------------------------------------------------------------- places
const S_SAM = 0.62;
const S_ZOE = 0.56;
const S_MIA = 0.6;
const S_BEN = 0.6;
const S_BIG = 1.1;
const S_SMALL = 0.62;

const SNOW0: V3 = [8.8, 0, -37.0]; // the snowman on the lawn
const SNOW1: V3 = [6.4, 0, -36.4]; // ...after Ben looked away for one second
const KIDS: Record<string, V3> = {sam: [-0.3, 0, -34.6], zoe: [0.9, 0, -35.6], mia: [-1.2, 0, -36.4], ben: [0.2, 0, -37.2]};
const BEHIND: V3 = [-2.7, 0, -35.7]; // right behind them, when the lights came back
const ZS: V3 = [1.0, 0, -30.8]; // where Zoe ends up after slipping
const SAM6: V3 = [0.2, 0, -32.6]; // Sam, standing between Zoe and the snowman
const SN6: V3 = [0.2, 0, -35.6]; // the snowman, facing Sam
const SMALL: V3 = [6.5, 0, -35.2]; // the little snowman, next morning

const kidLook = (k: string, target: V3) => faceTo(KIDS[k], target);
/** Zoe sitting on the ground (k = 1) after slipping */
const sitPose = (k: number, t: number): Pose => ({legL: -1.45 * k, legR: -1.35 * k, armL: [0.55 * k, 0, -0.35 * k], armR: [0.55 * k, 0, 0.35 * k], lean: -0.15 * k, bob: Math.sin(t * 20) * 0.015 * k});
const sitPos = (p: V3, k: number, s: number): V3 => [p[0], -1.62 * s * k, p[2]];

// ---------- 1. hook: the snowman's face... then the kids who can't stop watching it ----------
const hook = (t: number): Shot => {
  const rot0 = faceTo(SNOW0, [0.2, 0, -35.6]);
  if (t < 1.35) {
    const d: V3 = [Math.sin(rot0), 0, Math.cos(rot0)];
    const dist = mix(7.2, 6.0, t / 1.35);
    const head: V3 = [SNOW0[0], 4.12 * S_BIG + 0.15, SNOW0[2]];
    return snowy(
      {
        cam: {pos: [head[0] + d[0] * dist + 0.3, head[1] + 0.1, head[2] + d[2] * dist + 0.4], look: [head[0], head[1] - 0.75, head[2]]},
        focus: [6, 0, -36],
        node: <Snowman pos={SNOW0} rotY={rot0} scale={S_BIG} glow={kf(t, [[0, 0.6], [0.5, 1]])} grin="creepy" headTurn={kf(t, [[0, -0.45], [0.7, 0]])} />,
      },
      t,
      260,
    );
  }
  const u = t - 1.35;
  const jumped = u >= 1.25;
  const snow = jumped ? SNOW1 : SNOW0;
  const benAway = u > 0.95 && u < 1.55;
  return snowy(
    {
      cam: {pos: [-10.6 + 0.35 * u, 7.6, -29.8 - 0.15 * u], look: [4.6, 3.3, -36.2]},
      focus: [3, 0, -35],
      node: (
        <>
          <Snowman pos={snow} rotY={faceTo(snow, [0.2, 0, -35.6])} scale={S_BIG} glow={1} grin="creepy" />
          <SnowPuff t={u} te={1.25} at={SNOW1} s={0.9} />
          <Blocky look={CAST.sam} pos={KIDS.sam} rotY={kidLook('sam', snow)} scale={S_SAM} pose={shiver(t)} expr="scared" />
          <Blocky look={CAST.zoe} pos={KIDS.zoe} rotY={kidLook('zoe', snow)} scale={S_ZOE} pose={idle(t, 1)} expr="sus" />
          <Blocky look={CAST.mia} pos={KIDS.mia} rotY={kidLook('mia', snow)} scale={S_MIA} pose={shiver(t, 2)} expr="scared" />
          <Blocky
            look={CAST.ben}
            pos={KIDS.ben}
            rotY={kidLook('ben', snow)}
            scale={S_BEN}
            pose={{...idle(t, 3), headTurn: benAway ? -1.0 : 0}}
            expr={u < 1.55 ? 'scared' : 'shock'}
          />
        </>
      ),
    },
    t,
  );
};

// ---------- 2. Zoe laughed at Sam for being scared of a snowman ----------
const tease = (t: number): Shot => {
  const sam = KIDS.sam;
  const zoe = KIDS.zoe;
  return snowy(
    {
      cam: {pos: [6.4 - 0.25 * t, 3.1, -32.3], look: [0.3, 1.55, -35.2]},
      focus: [2, 0, -35],
      node: (
        <>
          <Blocky look={CAST.sam} pos={sam} rotY={faceTo(sam, SNOW1) - 0.1} scale={S_SAM} pose={shiver(t)} expr="scared" />
          <Blocky
            look={CAST.zoe}
            pos={zoe}
            rotY={0.15}
            scale={S_ZOE}
            pose={{...laugh(t), armL: [-1.35, 0, -0.6], headTurn: -0.35}}
            expr="laugh"
          />
          <Blocky look={CAST.mia} pos={KIDS.mia} rotY={faceTo(KIDS.mia, SNOW1)} scale={S_MIA} pose={shiver(t, 2)} expr="scared" />
          <Blocky look={CAST.ben} pos={KIDS.ben} rotY={faceTo(KIDS.ben, SNOW1)} scale={S_BEN} pose={shiver(t, 3)} expr="scared" />
        </>
      ),
    },
    t,
  );
};

// ---------- 3. then every light on the street went out ----------
const flick = (t: number, t0: number, t1: number, on: boolean) => {
  // flickering between t0 and t1, ending in `on`
  if (t < t0) return on ? 1 : 0;
  if (t >= t1) return on ? 0 : 1;
  const k = Math.floor((t - t0) * 14) % 3;
  return k === 1 ? (on ? 0 : 1) : on ? 1 : 0;
};
const dark = (t: number): Shot => {
  const d = flick(t, 0.6, 1.5, false);
  const gone = t > 2.05; // its eyes vanish in the dark: it is moving
  return snowy(
    {
      cam: {pos: [-10.0 + 0.2 * t, 7.4, -30.0], look: [4.4, 1.1, -36.3]},
      focus: [3, 0, -35],
      dark: d,
      node: (
        <>
          {!gone && <Snowman pos={SNOW1} rotY={faceTo(SNOW1, [0.2, 0, -35.6])} scale={S_BIG} glow={1} grin="creepy" light={d < 0.5} />}
          <Blocky look={CAST.sam} pos={KIDS.sam} rotY={kidLook('sam', SNOW1)} scale={S_SAM} pose={shiver(t)} expr="scared" />
          <Blocky look={CAST.zoe} pos={KIDS.zoe} rotY={kidLook('zoe', SNOW1)} scale={S_ZOE} pose={idle(t, 1)} expr={t > 0.7 ? 'scared' : 'smug'} />
          <Blocky look={CAST.mia} pos={KIDS.mia} rotY={kidLook('mia', SNOW1)} scale={S_MIA} pose={shiver(t, 2)} expr="scared" />
          <Blocky look={CAST.ben} pos={KIDS.ben} rotY={kidLook('ben', SNOW1)} scale={S_BEN} pose={shiver(t, 3)} expr="scared" />
        </>
      ),
    },
    t,
  );
};

// ---------- 4. when they came back on... it was right behind them ----------
const behind = (t: number): Shot => {
  const d = flick(t, 0.75, 1.15, true);
  const turn = clamp((t - 1.85) / 0.3);
  const ex: Expr = t < 2.05 ? 'scared' : 'shock';
  const kid = (k: string, sc: number, seed: number, sign: number) => (
    <Blocky
      look={(CAST as any)[k]}
      pos={KIDS[k]}
      rotY={faceTo(KIDS[k], SNOW1)}
      scale={sc}
      pose={{...shiver(t, seed), headTurn: sign * 0.95 * turn, armL: [-0.9 * turn, 0, -0.4], armR: [-0.9 * turn, 0, 0.4]}}
      expr={ex}
    />
  );
  return snowy(
    {
      cam: {pos: kf3(t, [[0, [7.6, 3.4, -34.6]], [3.2, [6.8, 3.4, -34.8]]]), look: [-1.2, 2.0, -35.7]},
      focus: [1, 0, -35],
      dark: d,
      node: (
        <>
          <Snowman pos={BEHIND} rotY={faceTo(BEHIND, [6, 0, -35.7])} scale={S_BIG} glow={1} grin="creepy" arms={kf(t, [[1.1, 0.2], [1.8, 1]])} light={d < 0.5} />
          {kid('sam', S_SAM, 0, 1)}
          {kid('zoe', S_ZOE, 1, -1)}
          {kid('mia', S_MIA, 2, 1)}
          {kid('ben', S_BEN, 3, -1)}
        </>
      ),
    },
    t,
  );
};

// ---------- 5. everyone ran. Zoe slipped on the ice ----------
const run = (t: number): Shot => {
  const go = (z0: number, sp: number) => z0 + sp * Math.max(0, t - 0.45);
  const out = (x0: number, x1: number) => mix(x0, x1, clamp((t - 0.45) / 1.4));
  // Zoe: runs, slips at 1.25 (spins round), slides, ends sitting at ZS
  const slip = clamp((t - 1.25) / 0.4);
  const zoeZ = t < 1.25 ? go(KIDS.zoe[2], 4.2) : mix(go(KIDS.zoe[2], 4.2) - 4.2 * (t - 1.25), ZS[2], slip);
  const zoeX = t < 1.25 ? KIDS.zoe[0] : mix(KIDS.zoe[0], ZS[0], slip);
  const sn = jump(t, 1.95, BEHIND, SN6);
  return snowy(
    {
      cam: {pos: [0.3, 4.7, -23.4], look: [0.4, 1.7, -34.0]},
      focus: [1, 0, -30],
      node: (
        <>
          <Snowman pos={sn} rotY={faceTo(sn, ZS)} scale={S_BIG} glow={1} grin="creepy" arms={1} />
          <SnowPuff t={t} te={1.95} at={SN6} s={0.9} />
          <Blocky look={CAST.mia} pos={[out(-1.2, -3.8), 0, go(KIDS.mia[2], 6.6)]} rotY={-0.2} scale={S_MIA} pose={t < 0.45 ? shiver(t, 2) : runPose(t, 6.6, S_MIA)} expr="scared" />
          <Blocky look={CAST.ben} pos={[out(0.2, 3.9), 0, go(KIDS.ben[2], 6.8)]} rotY={0.25} scale={S_BEN} pose={t < 0.45 ? shiver(t, 3) : runPose(t, 6.8, S_BEN)} expr="scared" />
          <Blocky look={CAST.sam} pos={[out(-0.3, -3.0), 0, go(KIDS.sam[2], 5.6)]} rotY={-0.15} scale={S_SAM} pose={t < 0.45 ? shiver(t) : runPose(t, 5.6, S_SAM)} expr="scared" />
          <Blocky
            look={CAST.zoe}
            pos={t < 1.25 ? [zoeX, 0, zoeZ] : [zoeX, sitPos(ZS, slip, S_ZOE)[1], zoeZ]}
            rotY={t < 1.25 ? 0 : mix(0, PI - 0.55, slip)}
            scale={S_ZOE}
            pose={t < 0.45 ? idle(t, 1) : t < 1.25 ? runPose(t, 4.2, S_ZOE) : sitPose(slip, t)}
            expr={expr(t, [[0, 'scared'], [1.25, 'shock'], [2.1, 'scared']])}
          />
        </>
      ),
    },
    t,
  );
};

// ---------- 6. Sam turned around and stared right into its eyes ----------
const zoeSitting = (t: number) => <Blocky look={CAST.zoe} pos={sitPos(ZS, 1, S_ZOE)} rotY={PI - 0.55} scale={S_ZOE} pose={sitPose(1, t)} expr="scared" />;
const bigOne = (glow = 1) => <Snowman pos={SN6} rotY={faceTo(SN6, SAM6)} scale={S_BIG} glow={glow} grin="creepy" arms={1} />;
const stare = (t: number): Shot => {
  if (t < 1.45) {
    const SAM0: V3 = [-0.9, 0, -25.8];
    const turn = clamp((t - 0.15) / 0.35);
    const w = clamp((t - 0.5) / 0.85);
    const sam = mix3(SAM0, SAM6, w);
    return snowy(
      {
        cam: {pos: [0.4, 4.6, -20.0], look: [0.2, 2.2, -34.0]},
        focus: [1, 0, -31],
        node: (
          <>
            {bigOne()}
            {zoeSitting(t)}
            <Blocky look={CAST.sam} pos={sam} rotY={mix(0, faceTo(SAM0, SAM6), turn)} scale={S_SAM} pose={t < 0.5 || w >= 1 ? idle(t) : walkPose(t, 3.6, S_SAM, 1.1)} expr="scared" />
          </>
        ),
      },
      t,
    );
  }
  const u = t - 1.45;
  return snowy(
    {
      cam: {pos: kf3(u, [[0, [2.8, 3.0, -36.4]], [1.6, [2.4, 2.95, -35.9]]]), look: [0.2, 2.15, -32.6]},
      focus: [1, 0, -33],
      node: (
        <>
          {bigOne()}
          {zoeSitting(t)}
          <Blocky look={CAST.sam} pos={SAM6} rotY={PI} scale={S_SAM} pose={{...idle(t), armL: [0, 0, -0.5], armR: [0, 0, 0.5]}} expr="scared" />
        </>
      ),
    },
    t,
  );
};

// ---------- 7. "Run, Zoe! I won't look away!" (from behind Sam: what he is facing) ----------
const ZOE_HOME: V3 = [6.5, 0, -27.8];
const shout = (t: number): Shot => {
  const up = clamp((t - 0.3) / 0.35);
  const r = clamp((t - 0.7) / 1.5);
  return snowy(
    {
      cam: {pos: [-4.0, 3.7, -25.4], look: [1.3, 2.1, -33.6]},
      focus: [0, 0, -32],
      node: (
        <>
          {bigOne()}
          <Blocky look={CAST.sam} pos={SAM6} rotY={PI} scale={S_SAM} pose={{...idle(t), armL: [0, 0, -1.25], armR: [0, 0, 1.25]}} expr="shock" />
          <Blocky
            look={CAST.zoe}
            pos={t < 0.7 ? sitPos(ZS, 1 - up, S_ZOE) : mix3(ZS, ZOE_HOME, r)}
            rotY={t < 0.7 ? mix(PI - 0.55, faceTo(ZS, ZOE_HOME), up) : faceTo(ZS, ZOE_HOME)}
            scale={S_ZOE}
            pose={t < 0.7 ? sitPose(1 - up, t) : runPose(t, 4.6, S_ZOE)}
            expr="scared"
          />
        </>
      ),
    },
    t,
  );
};

// ---------- 8. he stared until everyone was safe inside. Then... he blinked ----------
const SIDE = {pos: [-15.5, 4.6, -33.6] as V3, look: [3.0, 2.2, -32.9] as V3};
const blink = (t: number): Shot => {
  if (t < 1.95) {
    // side view: the snowman, Sam with his arms out, and Zoe running into the lit doorway behind them
    const a = clamp(t / 1.3);
    const zoe: V3 = a < 0.3 ? mix3(ZOE_HOME, [5.2, 0, HZ], a / 0.3) : mix3([5.2, 0, HZ], [10.6, 0, HZ], (a - 0.3) / 0.7);
    return snowy(
      {
        cam: {pos: [SIDE.pos[0] + 0.3 * t, SIDE.pos[1], SIDE.pos[2]], look: SIDE.look},
        focus: [4, 0, -32],
        node: (
          <>
            {bigOne()}
            <Blocky look={CAST.sam} pos={SAM6} rotY={PI} scale={S_SAM} pose={{...idle(t), armL: [0, 0, -1.25], armR: [0, 0, 1.25]}} expr="scared" />
            {t < 1.42 && <Blocky look={CAST.zoe} pos={zoe} rotY={PI / 2} scale={S_ZOE} pose={a < 1 ? runPose(t, 4.6, S_ZOE) : idle(t)} expr="scared" />}
            <Door open={kf(t, [[1.35, 1], [1.6, 0]], (x) => x * x)} />
          </>
        ),
      },
      t,
    );
  }
  const u = t - 1.95;
  const blinkK = u >= 0.62 && u < 0.92 ? 1 : 0;
  const after = u >= 0.92;
  if (after) {
    // the same side view: nobody there any more
    return snowy({cam: {pos: [SIDE.pos[0] + 0.6 + 0.25 * (u - 0.92), SIDE.pos[1], SIDE.pos[2]], look: SIDE.look}, focus: [4, 0, -32], node: null}, t, 380);
  }
  return snowy(
    {
      cam: {pos: kf3(u, [[0, [2.6, 2.95, -36.2]], [0.62, [2.35, 2.95, -35.8]]]), look: [0.2, 2.2, -32.6]},
      focus: [1, 0, -34],
      black: blinkK,
      node: (
        <>
          {bigOne()}
          <Blocky look={CAST.sam} pos={SAM6} rotY={PI} scale={S_SAM} pose={{...idle(t), armL: [0, 0, -1.0], armR: [0, 0, 1.0], headNod: 0.06}} expr={u < 0.2 ? 'scared' : 'tired'} />
        </>
      ),
    },
    t,
  );
};

// ---------- 9. the next morning, there were two snowmen on the lawn ----------
const ZOE9: V3 = [1.4, 0, -35.6];
const morning = (t: number): Shot =>
  snowy(
    {
      sky: 'dusk',
      cam: {pos: kf3(t, [[0, [-6.4, 3.6, -30.6]], [3.0, [-5.6, 3.5, -31.0]]]), look: [6.6, 2.0, -36.2]},
      focus: [5, 0, -35],
      node: (
        <>
          <Snowman pos={SNOW0} rotY={faceTo(SNOW0, ZOE9)} scale={S_BIG} grin="smile" />
          <Snowman pos={SMALL} rotY={faceTo(SMALL, ZOE9)} scale={S_SMALL} grin="smile" glasses />
          <Blocky look={CAST.zoe} pos={ZOE9} rotY={faceTo(ZOE9, SMALL)} scale={S_ZOE} pose={idle(t, 1)} expr="sad" />
        </>
      ),
    },
    t,
    90,
  );

// ---------- 10. the little one was wearing Sam's glasses ----------
const glasses = (t: number): Shot => {
  const rot = faceTo(SMALL, ZOE9);
  const d: V3 = [Math.sin(rot), 0, Math.cos(rot)];
  const head = 4.12 * S_SMALL;
  const dist = kf(t, [[0, 3.4], [3.9, 2.6]]);
  const glow = kf(t, [[2.1, 0], [2.7, 0.85]]);
  return snowy(
    {
      sky: 'dusk',
      cam: {pos: [SMALL[0] + d[0] * dist - 0.2, head + 0.05, SMALL[2] + d[2] * dist - 0.25], look: [SMALL[0], head - 0.62, SMALL[2]]},
      focus: [5, 0, -35],
      node: (
        <>
          <Snowman pos={SNOW0} rotY={faceTo(SNOW0, ZOE9)} scale={S_BIG} grin="smile" glow={glow * 0.9} light={false} />
          <Snowman pos={SMALL} rotY={rot} scale={S_SMALL} grin="smile" glasses glow={glow} headTilt={kf(t, [[2.3, 0], [3.4, 0.13]])} light={false} />
        </>
      ),
    },
    t,
    90,
  );
};

export const SCENES: Record<string, (t: number) => Shot> = {hook, tease, dark, behind, run, stare, shout, blink, morning, glasses};
