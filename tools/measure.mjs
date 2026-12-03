// measure.mjs — every number the project shows comes from here (writes numbers.json).
// Runs the real compiled firmware (.hex built by tools/build-firmware.sh) on the avr8js
// ATmega328P emulator for each public-domain song, for both:
//   - Drawer Organ (4 voices, software mixing, one pin)
//   - baseline 1: the same song played with Arduino's tone() (one voice)
//   - baseline 2: the same song played by Playtune (3 voices, one timer and one pin each)
// and counts, from inside the emulated chip:
//   notes heard  : a note counts as heard when the chip starts it within 25 ms of when
//                  the MIDI file says it starts, at the right pitch (25 ms: wide enough that
//                  Playtune's slowly drifting clock is not counted against it, see timing):
//                  Drawer Organ -> the start volume (60) written to that note's voice, vol[v]
//                  tone()       -> that note written to toneNote (the note tone() is playing)
//                  Playtune     -> that note written to pt_note_started (Playtune started it)
//   CPU used     : cycles spent in the sound interrupt / all cycles
//   max voices   : most voice LEDs (pins 4..7) lit at once
//   timing       : how far each heard note's start is from the MIDI file's time
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { convert, midiToNotes, allocate } from '../web/src/song.js';
import { playtuneScore, PLAYTUNE_VOICES } from './make-playtune-score.mjs';
import { parseHex, patchSong, Uno, F_CPU, AUDIO_RATE, avr8jsVersion } from '../web/src/emu.js';

const fw = JSON.parse(readFileSync('firmware/hex/firmware.json', 'utf8'));
const sources = JSON.parse(readFileSync('songs/sources.json', 'utf8'));
const organHex = parseHex(readFileSync('firmware/hex/template.hex', 'utf8'));
const toneHex = parseHex(readFileSync('firmware/hex/template_tone.hex', 'utf8'));
const ptHex = parseHex(readFileSync('firmware/hex/template_playtune.hex', 'utf8'));
const PEAK = 60, WINDOW_S = 0.025;

function runSong(flash, kind, seconds, isrWord) {
  const u = new Uno(flash, { isrVectorWord: isrWord, pwmFromRegister: kind === 'organ' });
  const starts = [];                 // {t, v, n}: v = voice (organ) , n = note (tone)
  if (kind === 'organ') {
    const base = fw.template.ram.vol.addr;
    for (let v = 0; v < 4; v++) u.cpu.writeHooks[base + v] = (val) => { if (val === PEAK) starts.push({ t: u.cpu.cycles / F_CPU, v }); return false; };
  } else if (kind === 'playtune') {
    u.cpu.writeHooks[fw.template_playtune.ram.pt_note_started.addr] = (val) => { if (val) starts.push({ t: u.cpu.cycles / F_CPU, n: val }); return false; };
  } else {
    u.cpu.writeHooks[fw.template_tone.ram.toneNote.addr] = (val) => { if (val) starts.push({ t: u.cpu.cycles / F_CPU, n: val }); return false; };
  }
  const total = Math.ceil((seconds + 0.25) * AUDIO_RATE);
  const t0 = performance.now();
  for (let done = 0; done < total; done += AUDIO_RATE) u.run(Math.min(AUDIO_RATE, total - done));
  const wall = (performance.now() - t0) / 1000;
  let maxVoices = 0;
  for (const [, l] of u.ledLog) maxVoices = Math.max(maxVoices, ((l & 1) + ((l >> 1) & 1) + ((l >> 2) & 1) + ((l >> 3) & 1)));
  return { starts: starts.filter(s => s.t <= seconds + 0.01), cpuPct: 100 * u.isrCycles / u.cpu.cycles, maxVoices, realtimeX: (total / AUDIO_RATE) / wall };
}

// match every note of the song to a start the chip made (same voice for the organ,
// same pitch for tone()), within WINDOW_S of the MIDI time; each start used once
function heard(placed, starts, kind) {
  const used = new Uint8Array(starts.length), errs = [], hit = [];
  for (const p of [...placed].sort((a, b) => a.time - b.time)) {
    let best = -1, bestErr = Infinity;
    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      if (used[i] || (kind === 'organ' ? s.v !== p.voice : s.n !== p.note)) continue;
      const e = Math.abs(s.t - p.time);
      if (e <= WINDOW_S && e < bestErr) { best = i; bestErr = e; }
      if (s.t > p.time + WINDOW_S) break;
    }
    if (best >= 0) { used[best] = 1; errs.push(bestErr * 1000); hit.push(p); }
  }
  errs.sort((a, b) => a - b);
  return { heard: errs.length, hit, timing: { mean_ms: errs.reduce((s, x) => s + x, 0) / (errs.length || 1), p95_ms: errs[Math.floor(errs.length * 0.95)] ?? null, max_ms: errs[errs.length - 1] ?? null } };
}

const songs = [];
for (const s of sources) {
  const midi = readFileSync('songs/' + s.file);
  const c = convert(midi, fw.song_capacity);
  // placed notes with voice + exact MIDI time (re-run allocation the same way convert does)
  const placed = allocate(midiToNotes(midi).notes).placed;
  const organ = runSong(patchSong(organHex, fw.template.song.addr, fw.song_capacity, c.song), 'organ', c.seconds, 22);
  const tone = runSong(patchSong(toneHex, fw.template_tone.song.addr, fw.song_capacity, c.song), 'tone', c.seconds, 14);
  // Playtune: timer interrupts on Timer1, Timer2 and Timer0 (vector words 22, 14, 28)
  const pts = playtuneScore(midiToNotes(midi).notes);
  const pt = runSong(patchSong(ptHex, fw.template_playtune.song.addr, fw.song_capacity_playtune, pts.bytes), 'playtune', c.seconds, [22, 14, 28]);
  const ho = heard(placed, organ.starts, 'organ'), ht = heard(placed, tone.starts, 'tone'), hp = heard(placed, pt.starts, 'playtune');
  const r = {
    id: s.id, title: s.title, source: s.source, midi_url: s.midi_url, license: s.license,
    seconds: +c.seconds.toFixed(1), song_bytes: c.song.length, midi_notes: c.notes, notes_dropped_by_converter: c.dropped,
    organ: { notes_heard: ho.heard, max_voices_at_once: organ.maxVoices, cpu_pct: +organ.cpuPct.toFixed(1), timing: ho.timing, emulator_realtime_x: +organ.realtimeX.toFixed(2) },
    tone: { notes_heard: ht.heard, cpu_pct: +tone.cpuPct.toFixed(2), timing: ht.timing, emulator_realtime_x: +tone.realtimeX.toFixed(2) },
    playtune: { notes_heard: hp.heard, notes_dropped_by_converter: pts.dropped.length, score_bytes: pts.bytes.length, cpu_pct: +pt.cpuPct.toFixed(1), timing: hp.timing, emulator_realtime_x: +pt.realtimeX.toFixed(2) },
  };
  // for the page's picture of the first song: every note (time, voice) and whether each firmware played it
  if (!songs.length) { const ok = (h) => new Set(h); const so = ok(ho.hit), st = ok(ht.hit), sp = ok(hp.hit);
    r.notes = [...placed].sort((a, b) => a.time - b.time).map(p => [+p.time.toFixed(3), p.voice, p.note, so.has(p) ? 1 : 0, st.has(p) ? 1 : 0, sp.has(p) ? 1 : 0]); }
  for (const k of ['organ', 'tone', 'playtune']) for (const m of ['mean_ms', 'p95_ms', 'max_ms']) r[k].timing[m] = r[k].timing[m] == null ? null : +r[k].timing[m].toFixed(2);
  songs.push(r);
  console.log(r.id, 'organ', r.organ.notes_heard, '/', r.midi_notes, 'voices', r.organ.max_voices_at_once, 'cpu', r.organ.cpu_pct, '% | tone', r.tone.notes_heard, 'cpu', r.tone.cpu_pct, '% | playtune', r.playtune.notes_heard, 'cpu', r.playtune.cpu_pct, '%');
}

const sum = (f) => songs.reduce((s, x) => s + f(x), 0);
const bytesPerMin = songs.map(x => x.song_bytes / (x.seconds / 60)).sort((a, b) => a - b);
let commit = process.env.COMMIT || 'uncommitted';
if (!process.env.COMMIT) try { commit = execSync('git rev-parse --short HEAD').toString().trim() + (execSync('git status --porcelain firmware web/src tools songs').toString().trim() ? '+dirty' : ''); } catch {}
const numbers = {
  measured_at: new Date().toISOString(), commit, heard_window_ms: WINDOW_S * 1000, emulator: 'avr8js ' + avr8jsVersion, board: fw.board,
  arduino_avr_core: fw.arduino_avr_core,
  firmware_flash_bytes: { drawer_organ: fw.DrawerOrgan.flash_bytes, tone_baseline: fw.ToneBaseline.flash_bytes, playtune_baseline: fw.PlaytuneBaseline.flash_bytes },
  song_capacity_bytes: fw.song_capacity,
  headline: {
    voices: Math.max(...songs.map(x => x.organ.max_voices_at_once)),
    baseline_voices: 1,
    playtune_voices: PLAYTUNE_VOICES,
    playtune_pins: PLAYTUNE_VOICES,
    notes_total: sum(x => x.midi_notes),
    organ_notes_heard: sum(x => x.organ.notes_heard),
    tone_notes_heard: sum(x => x.tone.notes_heard),
    playtune_notes_heard: sum(x => x.playtune.notes_heard),
    playtune_timing_max_ms: Math.max(...songs.map(x => x.playtune.timing.max_ms)),
    playtune_cpu_pct: +(sum(x => x.playtune.cpu_pct) / songs.length).toFixed(1),
    tone_timing_max_ms: Math.max(...songs.map(x => x.tone.timing.max_ms)),
    organ_cpu_pct: +(sum(x => x.organ.cpu_pct) / songs.length).toFixed(1),
    organ_timing_max_ms: Math.max(...songs.map(x => x.organ.timing.max_ms)),
    // minutes of music that fit in the song area, from the busiest and the sparsest of the measured songs
    minutes_that_fit: { min: Math.floor(fw.song_capacity / bytesPerMin[bytesPerMin.length - 1]), max: Math.floor(fw.song_capacity / bytesPerMin[0]) },
    songs: songs.length, seconds_total: +sum(x => x.seconds).toFixed(1),
  },
  songs,
};
writeFileSync('numbers.json', JSON.stringify(numbers, null, 1) + '\n');
console.log(JSON.stringify(numbers.headline, null, 1));
