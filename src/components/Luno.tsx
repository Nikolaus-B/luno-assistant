'use client';

import dynamic from 'next/dynamic';
import { Component, memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Network from './Network';

// 3D loads after first paint; the poster image holds the exact same box, so nothing shifts.
const LunoScene = dynamic(() => import('./LunoScene'), { ssr: false });

function hasWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext(); // free the probe context
    return !!gl;
  } catch {
    return false;
  }
}

// If the model or WebGL fails, keep the poster and the conversation instead of crashing the page.
class Fallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Luno({ mood }: { mood: string }) {
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  // Unknown until mounted: neither drawn (no-WebGL) nor waiting, so the network never draws, retracts, redraws.
  const [webgl, setWebgl] = useState<boolean>();
  useEffect(() => setWebgl(hasWebGL()), []);
  // Off-screen: stop the render loop and the CSS loops; they resume where they were.
  const box = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setActive(e.isIntersecting));
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);

  return (
    <div className="luno" ref={box} data-mood={mood} data-ready={ready} data-webgl={webgl} data-active={active}>
      <Network />
      {/* Floor shadow + thruster glow live in CSS so they can fade past the canvas edge. */}
      <div className="luno-floor" ref={floor} aria-hidden="true" />
      <div className="luno-echo" aria-hidden="true">
        <span /><span /><span />
      </div>
      {/* Poster is a real image so it is the LCP element (typed text would keep moving LCP). */}
      <img className="luno-poster" src="/luno-poster.webp" alt="" width={720} height={720} fetchPriority="high" />
      {webgl && (
        <div className="luno-canvas" aria-hidden="true">
          <Fallback>
            <LunoScene onReady={onReady} active={active} floor={floor} />
          </Fallback>
        </div>
      )}
    </div>
  );
}

// Typing re-renders the conversation on every key; the robot only cares about its mood.
export default memo(Luno);
