import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import timeline from './timeline.json';
import {clamp} from './util';

/** the hook line in big text at the top, on screen from the very first frame of the first scene */
export const HookTitle: React.FC = () => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const tl = timeline as any;
  const first = tl.scenes[0];
  const title: string | undefined = tl.title;
  if (!title || frame >= first.from + first.frames) return null;
  const t = frame / fps;
  const out = clamp((first.from + first.frames - frame) / 6);
  const pulse = 1 + 0.03 * Math.sin(t * 6);
  const [head, ...rest] = title.replace(/\.\.\./g, '…').split('…');
  return (
    <div
      style={{
        position: 'absolute',
        top: 150,
        left: 50,
        right: 50,
        textAlign: 'center',
        fontFamily: 'Nunito',
        fontWeight: 900,
        lineHeight: 1.08,
        opacity: out,
        transform: `scale(${pulse})`,
      }}
    >
      <div style={{fontSize: 70, color: '#ffd21f', WebkitTextStroke: '12px #000', paintOrder: 'stroke fill', letterSpacing: 2}}>{(head + '…').toUpperCase()}</div>
      <div style={{fontSize: 84, color: '#ffffff', WebkitTextStroke: '14px #000', paintOrder: 'stroke fill', marginTop: 8}}>{rest.join('…').trim()}</div>
    </div>
  );
};
