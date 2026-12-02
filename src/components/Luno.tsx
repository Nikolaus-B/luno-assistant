'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';

// 3D loads after first paint; the SVG poster holds the exact same box, so nothing shifts.
const LunoScene = dynamic(() => import('./LunoScene'), { ssr: false });

function hasWebGL() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export default function Luno({ mood }: { mood: string }) {
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const [webgl, setWebgl] = useState(false);
  useEffect(() => setWebgl(hasWebGL()), []);

  return (
    <div className="luno" data-mood={mood} data-ready={ready}>
      <div className="luno-orbits" aria-hidden="true">
        <span /><span /><span />
      </div>
      <div className="luno-echo" aria-hidden="true">
        <span /><span /><span />
      </div>
      {/* Poster is a real image so it is the LCP element (typed text would keep moving LCP). */}
      <img className="luno-poster" src="/luno-poster.webp" alt="" width={720} height={720} fetchPriority="high" />
      {webgl && (
        <div className="luno-canvas" aria-hidden="true">
          <LunoScene onReady={onReady} />
        </div>
      )}
    </div>
  );
}
