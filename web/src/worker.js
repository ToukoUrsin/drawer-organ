// worker.js — the emulated Arduino Uno runs here, off the main thread.
// It renders pin 3 in short chunks and posts them back with the LED changes.
import { Uno, AUDIO_RATE, F_CPU } from './emu.js';

let job = 0, allowed = 4;          // seconds of song the page wants rendered so far
const CHUNK = Math.round(AUDIO_RATE * 0.2);   // 0.2 s of sound per message

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'stop') { job++; return; }
  if (m.type === 'allow') { allowed = m.upTo; return; }
  if (m.type === 'load') start(m);
};

function start({ flash, isrWord, seconds, id, ahead = 4 }) {
  const my = ++job;
  allowed = ahead;
  const uno = new Uno(new Uint8Array(flash), { isrVectorWord: isrWord });
  const total = Math.ceil(seconds * AUDIO_RATE);
  let done = 0, busy = 0;           // busy = ms spent emulating (speed = song seconds per busy second)
  const step = () => {
    if (my !== job) return;                     // a newer song replaced this one
    const n = Math.min(CHUNK, total - done);
    if (n <= 0) { self.postMessage({ type: 'end', id }); return; }
    if (done / AUDIO_RATE >= allowed) { setTimeout(step, 30); return; }   // far enough ahead: wait
    const s0 = performance.now();
    const from = uno.ledLog.length;
    const samples = uno.run(n);
    const leds = uno.ledLog.slice(from).map(([c, b]) => [c / F_CPU, b]);
    done += n;
    busy += performance.now() - s0;
    const speed = (done / AUDIO_RATE) / (busy / 1000);
    self.postMessage({ type: 'chunk', id, t: (done - n) / AUDIO_RATE, samples, leds, speed,
      cpu: uno.isrCount ? uno.isrCycles / uno.cpu.cycles : 0 }, [samples.buffer]);
    setTimeout(step, 0);
  };
  step();
}
