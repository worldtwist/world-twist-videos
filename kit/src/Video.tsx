import React, {useLayoutEffect, useState, useEffect} from 'react';
import {AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import * as THREE from 'three';
import '@fontsource/nunito/900.css';
import timeline from './timeline.json';
import {SCENES} from './scenes';
import {World, Sky} from './World';
import look from './look.json';
import {HookTitle} from './HookTitle';
import {Captions} from './Captions';
import {Labels} from './Labels';
import {V3} from './util';

const LOOK = look as {sky?: Sky};
const scenes = (timeline as any).scenes as {id: string; from: number; frames: number; dur: number}[];

const CameraRig: React.FC<{pos: V3; look: V3; fov?: number}> = ({pos, look, fov = 50}) => {
  const {camera} = useThree();
  useLayoutEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.fov = fov;
    cam.near = 0.1;
    cam.far = 600;
    cam.updateProjectionMatrix();
    cam.lookAt(look[0], look[1] + 0.4, look[2]);
  });
  return null;
};

export const Video: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const [handle] = useState(() => delayRender('font'));
  useEffect(() => {
    document.fonts.load('900 128px Nunito').then(() => continueRender(handle));
  }, [handle]);
  const sc = scenes.find((s) => frame >= s.from && frame < s.from + s.frames) ?? scenes[scenes.length - 1];
  const t = (frame - sc.from) / fps;
  const shot = SCENES[sc.id](t);
  const sky: Sky = shot.sky ?? LOOK.sky ?? 'day';
  return (
    <AbsoluteFill style={{backgroundColor: '#5d9ef0'}}>
      <ThreeCanvas width={width} height={height} shadows flat gl={{antialias: true, preserveDrawingBuffer: true}} camera={{fov: 50, position: [0, 3, 15]}}>
        <CameraRig {...shot.cam} />
        <World focus={shot.focus} hideTable={sc.id === 'push' || !!(shot as any).hideTable} sky={sky} dark={shot.dark ?? 0} noMoon={!!(shot as any).noMoon} />
        {shot.node}
      </ThreeCanvas>
      {sky !== 'day' && (
        <AbsoluteFill style={{background: 'radial-gradient(ellipse 75% 60% at 50% 42%, rgba(0,0,0,0) 50%, rgba(0,0,0,0.6) 100%)'}} />
      )}
      {(shot.black ?? 0) > 0 && <AbsoluteFill style={{backgroundColor: '#000', opacity: shot.black}} />}
      {(shot.white ?? 0) > 0 && <AbsoluteFill style={{backgroundColor: shot.whiteColor ?? '#eafcff', opacity: shot.white}} />}
      <Labels shot={shot} before={SCENES[sc.id](t - 0.6)} after={SCENES[sc.id](t + 0.6)} width={width} height={height} />
      <Captions />
      <HookTitle />
    </AbsoluteFill>
  );
};
