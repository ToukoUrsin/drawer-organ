// measure.mjs — every number the project shows comes from here (writes numbers.json).
// Runs the real compiled firmware (.hex built by tools/build-firmware.sh) on the avr8js
// ATmega328P emulator for each public-domain song, for both:
//   - Drawer Organ (4 voices, software mixing, one pin)
//   - the baseline: the same song played with Arduino's tone() (one voice)
// and counts, from inside the emulated chip:
//   notes heard  : Drawer Organ -> writes of the start volume (60) to vol[v];
//                  tone()       -> writes to OCR2A (tone() sets it once per note)
//   CPU used     : cycles spent in the sound interrupt / all cycles
//   max voices   : most voice LEDs (pins 4..7) lit at once
//   timing       : when each note starts vs when the MIDI file says it should
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { convert, midiToNotes, TICK_S } from '../web/src/song.js';
import { parseHex, patchSong, Uno, F_CPU, AUDIO_RATE, avr8jsVersion } from '../web/src/emu.js';

const fw = JSON.parse(readFileSync('firmware/hex/firmware.json', 'utf8'));
const sources = JSON.parse(readFileSync('songs/sources.json', 'utf8'));
const organHex = parseHex(readFileSync('firmware/hex/template.hex', 'utf8'));
const toneHex = parseHex(readFileSync('firmware/hex/template_tone.hex', 'utf8'));
const OCR2A = 0xB3, PEAK = 60;

function runSong(flash, kind, seconds, isrWord) {
  const u = new Uno(flash, { isrVectorWord: isrWord });
  const starts = [];
  if (kind === 'organ') {
    const base = fw.template.ram.vol.addr;
    for (let v = 0; v < 4; v++) u.cpu.writeHooks[base + v] = (val) => { if (val === PEAK) starts.push({ t: u.cpu.cycles / F_CPU, v }); return false; };
  } else {
    u.cpu.writeHooks[OCR2A] = () => { starts.push({ t: u.cpu.cycles / F_CPU, v: 0 }); return false; };
  }
  const total = Math.ceil((seconds + 0.25) * AUDIO_RATE);
  const t0 = performance.now();
  for (let done = 0; done < total; done += AUDIO_RATE) u.run(Math.min(AUDIO_RATE, total - done));
  const wall = (performance.now() - t0) / 1000;
  let maxVoices = 0;
  for (const [, l] of u.ledLog) maxVoices = Math.max(maxVoices, ((l & 1) + ((l >> 1) & 1) + ((l >> 2) & 1) + ((l >> 3) & 1)));
  return { starts: starts.filter(s => s.t <= seconds + 0.01), cpuPct: 100 * u.isrCycles / u.cpu.cycles, maxVoices, realtimeX: (total / AUDIO_RATE) / wall };
}

// pair measured starts with the notes the converter placed, voice by voice, in order
function timing(placed, starts, onlyVoice0) {
  const errs = [];
  for (let v = 0; v < 4; v++) {
    if (onlyVoice0 && v > 0) break;
    const exp = placed.filter(n => n.voice === v).sort((a, b) => a.t0 - b.t0);
    const got = starts.filter(s => s.v === v);
    for (let i = 0; i < Math.min(exp.length, got.length); i++) errs.push(Math.abs(got[i].t - exp[i].time) * 1000);
  }
  errs.sort((a, b) => a - b);
  return { pairs: errs.length, mean_ms: errs.reduce((s, x) => s + x, 0) / (errs.length || 1), p95_ms: errs[Math.floor(errs.length * 0.95)] ?? null, max_ms: errs[errs.length - 1] ?? null };
}

const songs = [];
for (const s of sources) {
  const midi = readFileSync('songs/' + s.file);
  const c = convert(midi, fw.song_capacity);
  // placed notes with voice + exact MIDI time (re-run allocation the same way convert does)
  const { allocate } = await import('../web/src/song.js');
  const placed = allocate(midiToNotes(midi).notes).placed;
  const organ = runSong(patchSong(organHex, fw.template.song.addr, fw.song_capacity, c.song), 'organ', c.seconds, 22);
  const tone = runSong(patchSong(toneHex, fw.template_tone.song.addr, fw.song_capacity, c.song), 'tone', c.seconds, 14);
  const r = {
    id: s.id, title: s.title, source: s.source, midi_url: s.midi_url, license: s.license,
    seconds: +c.seconds.toFixed(1), song_bytes: c.song.length, midi_notes: c.notes, notes_dropped_by_converter: c.dropped,
    organ: { notes_heard: organ.starts.length, max_voices_at_once: organ.maxVoices, cpu_pct: +organ.cpuPct.toFixed(1), timing: timing(placed, organ.starts, false), emulator_realtime_x: +organ.realtimeX.toFixed(2) },
    tone: { notes_heard: tone.starts.length, cpu_pct: +tone.cpuPct.toFixed(1), timing: timing(placed, tone.starts, true), emulator_realtime_x: +tone.realtimeX.toFixed(2) },
  };
  for (const k of ['organ', 'tone']) for (const m of ['mean_ms', 'p95_ms', 'max_ms']) r[k].timing[m] = r[k].timing[m] == null ? null : +r[k].timing[m].toFixed(2);
  songs.push(r);
  console.log(r.id, 'organ', r.organ.notes_heard, '/', r.midi_notes, 'voices', r.organ.max_voices_at_once, 'cpu', r.organ.cpu_pct, '% | tone', r.tone.notes_heard, 'cpu', r.tone.cpu_pct, '%');
}

const sum = (f) => songs.reduce((s, x) => s + f(x), 0);
const bytesPerMin = songs.map(x => x.song_bytes / (x.seconds / 60)).sort((a, b) => a - b);
let commit = 'uncommitted';
try { commit = execSync('git rev-parse --short HEAD').toString().trim() + (execSync('git status --porcelain firmware web/src tools songs').toString().trim() ? '+dirty' : ''); } catch {}
const numbers = {
  measured_at: new Date().toISOString(), commit, emulator: 'avr8js ' + avr8jsVersion, board: fw.board,
  arduino_avr_core: fw.arduino_avr_core,
  firmware_flash_bytes: { drawer_organ: fw.DrawerOrgan.flash_bytes, tone_baseline: fw.ToneBaseline.flash_bytes },
  song_capacity_bytes: fw.song_capacity,
  headline: {
    voices: Math.max(...songs.map(x => x.organ.max_voices_at_once)),
    baseline_voices: 1,
    notes_total: sum(x => x.midi_notes),
    organ_notes_heard: sum(x => x.organ.notes_heard),
    tone_notes_heard: sum(x => x.tone.notes_heard),
    organ_cpu_pct: +(sum(x => x.organ.cpu_pct) / songs.length).toFixed(1),
    organ_timing_max_ms: Math.max(...songs.map(x => x.organ.timing.max_ms)),
    minutes_that_fit: Math.floor(fw.song_capacity / bytesPerMin[Math.floor(bytesPerMin.length / 2)]),
    songs: songs.length, seconds_total: +sum(x => x.seconds).toFixed(1),
  },
  songs,
};
writeFileSync('numbers.json', JSON.stringify(numbers, null, 1) + '\n');
console.log(JSON.stringify(numbers.headline, null, 1));
