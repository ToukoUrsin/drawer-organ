// render-audio.mjs — renders what the page plays to a WAV file, offline, with the same
// emulator and the same filters (high-pass 30 Hz, low-pass 7 kHz). Used for the demo film's sound.
//   node tools/render-audio.mjs songs/x.mid organ|tone seconds out.wav
import { readFileSync, writeFileSync } from 'node:fs';
import { convert } from '../web/src/song.js';
import { parseHex, patchSong, Uno, AUDIO_RATE } from '../web/src/emu.js';
const [mid, mode = 'organ', secs = '30', out = 'out.wav'] = process.argv.slice(2);
const fw = JSON.parse(readFileSync('firmware/hex/firmware.json', 'utf8'));
const c = convert(readFileSync(mid), fw.song_capacity);
const hex = mode === 'organ' ? 'template' : 'template_tone';
const u = new Uno(patchSong(parseHex(readFileSync('firmware/hex/' + hex + '.hex', 'utf8')), fw[hex].song.addr, fw.song_capacity, c.song), { isrVectorWord: mode === 'organ' ? 22 : 14 });
const n = Math.ceil(Math.min(+secs, c.seconds + 0.4) * AUDIO_RATE);
const x = new Float32Array(n);
for (let d = 0; d < n; d += AUDIO_RATE) x.set(u.run(Math.min(AUDIO_RATE, n - d)), d);
// RBJ biquads, as Web Audio's BiquadFilterNode
function biquad(sig, type, f0, fs, Q = Math.SQRT1_2) {
  const w = 2 * Math.PI * f0 / fs, cw = Math.cos(w), al = Math.sin(w) / (2 * Q);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
  if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; } else { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
  const y = new Float32Array(sig.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < sig.length; i++) { const v = (b0 * sig[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = sig[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
let y = biquad(biquad(x, 'hp', 30, AUDIO_RATE), 'lp', 7000, AUDIO_RATE);
const gain = (mode === 'organ' ? 0.5 : 0.15) * (+process.env.GAIN_X || 1);   // same levels as the page (x GAIN_X for the film)
const OUT = 48000, m = Math.floor(n * OUT / AUDIO_RATE), buf = Buffer.alloc(44 + m * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + m * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(OUT, 24); buf.writeUInt32LE(OUT * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(m * 2, 40);
let peak = 0;
for (let i = 0; i < m; i++) { const p = i * AUDIO_RATE / OUT, k = Math.floor(p), f = p - k; const v = ((y[k] ?? 0) * (1 - f) + (y[k + 1] ?? 0) * f) * gain; peak = Math.max(peak, Math.abs(v)); buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2); }
writeFileSync(out, buf);
console.log(out, (m / OUT).toFixed(1) + ' s', 'peak', peak.toFixed(3));
