import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Playback over a precomputed list of frames or events. The simulation result exists before playback
 * starts; speed only changes how fast the cursor moves, never what the result is.
 */
export interface Playback {
  i: number;
  playing: boolean;
  speed: number;
  atEnd: boolean;
  play: () => void;
  pause: () => void;
  step: () => void;
  back: () => void;
  reset: () => void;
  seek: (i: number) => void;
  setSpeed: (s: number) => void;
}

export function usePlayback(total: number, baseMs = 500): Playback {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const last = Math.max(0, total - 1);
  const lastRef = useRef(last);
  lastRef.current = last;
  useEffect(() => {
    setI((v) => Math.min(v, last));
  }, [last]);
  useEffect(() => {
    if (!playing) return;
    const h = window.setInterval(() => {
      setI((v) => {
        if (v >= lastRef.current) {
          setPlaying(false);
          return v;
        }
        return v + 1;
      });
    }, baseMs / speed);
    return () => window.clearInterval(h);
  }, [playing, speed, baseMs]);
  const play = useCallback(() => {
    setI((v) => (v >= lastRef.current ? 0 : v));
    setPlaying(true);
  }, []);
  const pause = useCallback(() => setPlaying(false), []);
  const step = useCallback(() => {
    setPlaying(false);
    setI((v) => Math.min(v + 1, lastRef.current));
  }, []);
  const back = useCallback(() => {
    setPlaying(false);
    setI((v) => Math.max(v - 1, 0));
  }, []);
  const reset = useCallback(() => {
    setPlaying(false);
    setI(0);
  }, []);
  const seek = useCallback((n: number) => setI(Math.max(0, Math.min(n, lastRef.current))), []);
  return { i, playing, speed, atEnd: i >= last, play, pause, step, back, reset, seek, setSpeed };
}
