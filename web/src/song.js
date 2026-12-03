// song.js — turn a MIDI file into Drawer Organ's compact song format.
// Shared by the web page (in the browser) and the build tools (in Node).
//
// Format: repeated [delta ticks as varint][command]
//   0x80|v, note : voice v (0..3) starts MIDI note
//   0x00|v       : voice v releases
//   0xFF         : end of song
// One tick = 64 samples at 15,625 Hz = 4.096 ms, the firmware's song clock.
import tonejsMidi from '@tonejs/midi';
const { Midi } = tonejsMidi;

export const TICK_S = 64 / 15625;
export const VOICES = 4;
export const LOW = 24, HIGH = 108;      // keep notes where the 15.6 kHz engine sounds clean

// Fold a note into LOW..HIGH by octaves.
const fold = (n) => { while (n < LOW) n += 12; while (n > HIGH) n -= 12; return n; };

// Reject files the converter would get wrong: SMPTE time (frames, not beats) and cut-off files.
export function checkMidi(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const fail = (code, msg) => { const e = new Error(msg); e.code = code; throw e; };
  const str = (i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b.length < 14 || str(0) !== 'MThd') fail('UNREADABLE', 'not a MIDI file');
  if (b[12] & 0x80) fail('SMPTE', 'SMPTE time division');
  const format = (b[8] << 8) | b[9], declared = (b[10] << 8) | b[11];
  if (format > 1) fail('FORMAT', 'type ' + format + ' MIDI (separate songs in one file)');
  let i = 8 + u32(4), tracks = 0, noEnd = 0;
  while (i + 8 <= b.length) {
    const len = u32(i + 4);
    if (i + 8 + len > b.length) fail('TRUNCATED', 'file is cut off');
    if (str(i) === 'MTrk') {
      tracks++;
      // every track should end with the End of Track event (FF 2F 00); a file cut and re-saved may not
      if (len < 3 || b[i + 8 + len - 3] !== 0xff || b[i + 8 + len - 2] !== 0x2f) noEnd++;
    }
    i += 8 + len;
  }
  if (!tracks) fail('TRUNCATED', 'no complete track');
  if (tracks < declared) fail('TRUNCATED', 'fewer tracks than the header says');
  return { format, noEnd };
}

// Parse MIDI bytes into a flat, sorted list of notes {t0, t1 (ticks), note, track}.
export function midiToNotes(bytes) {
  const { format, noEnd } = checkMidi(bytes);
  const midi = new Midi(bytes);
  const notes = [];
  let drums = 0, folded = 0;
  midi.tracks.forEach((tr, ti) => {
    if (tr.channel === 9) { drums += tr.notes.length; return; }   // skip General MIDI drums (channel 10)
    for (const n of tr.notes) {
      const moved = n.midi < LOW || n.midi > HIGH;
      if (moved) folded++;
      const t0 = Math.round(n.time / TICK_S);
      const t1 = Math.max(t0 + 1, Math.round((n.time + n.duration) / TICK_S));
      notes.push({ t0, t1, note: fold(n.midi), moved, track: ti, time: n.time, end: n.time + n.duration });
    }
  });
  notes.sort((a, b) => a.t0 - b.t0 || b.note - a.note);
  // a type-0 file is one track even when it holds several channels (the parser splits them by channel)
  const tracks = format === 0 ? 1 : midi.tracks.filter(t => t.notes.length).length;
  return { notes, drums, folded, noEnd, name: midi.name || '', tracks };
}

// Give every note one of the four voices. A note goes to a free voice, preferring
// the voice whose last note was closest in pitch (keeps melodic lines together).
// If all four are busy, the note is dropped and counted: one pin, four voices, no more.
// When a chord has more notes than free voices, its top note and its bass go first, so the
// melody and the root survive and inner notes are the ones dropped.
export function allocate(notes) {
  notes = bassFirstWhenFull(notes);
  const busyUntil = new Array(VOICES).fill(-1);
  const lastNote = [72, 64, 55, 48];                  // start like a choir: S, A, T, B
  const placed = [], dropped = [], cut = [];
  const prev = new Array(VOICES).fill(null);
  for (const n of notes) {
    let best = -1, bestDist = 1e9;
    for (let v = 0; v < VOICES; v++) {
      if (busyUntil[v] > n.t0) continue;
      const d = Math.abs(lastNote[v] - n.note);
      if (d < bestDist) { bestDist = d; best = v; }
    }
    if (best < 0) {
      // All four busy. A note above or below everything sounding (a melody over held chords, or a
      // new bass note) takes the voice of the oldest inner note, which is cut short. Otherwise it is dropped.
      const on = prev.slice().sort((a, b) => a.note - b.note);
      if (n.note > on[VOICES - 1].note || n.note < on[0].note) {
        const victim = on.slice(1, VOICES - 1).sort((a, b) => a.t0 - b.t0)[0];
        if (victim.t0 < n.t0) { victim.t1 = n.t0; best = victim.voice; cut.push(victim); }
      }
      if (best < 0) { dropped.push(n); continue; }
    }
    // Same voice restarting right as its last note ends: end the old note one tick
    // early so the new one is heard as a fresh attack, not one long tone.
    const p = prev[best];
    if (p && p.t1 === n.t0 && p.t1 - p.t0 > 1) p.t1 -= 1;
    busyUntil[best] = n.t1;
    lastNote[best] = n.note;
    const q = { ...n, voice: best };
    placed.push(q);
    prev[best] = q;
  }
  return { placed, dropped, cut };
}

function bassFirstWhenFull(notes) {
  const out = [], busy = [];
  for (let i = 0; i < notes.length; ) {
    let j = i; while (j < notes.length && notes[j].t0 === notes[i].t0) j++;
    const group = notes.slice(i, j);                 // sorted highest first
    const t0 = notes[i].t0;
    for (let k = busy.length - 1; k >= 0; k--) if (busy[k] <= t0) busy.splice(k, 1);
    const free = VOICES - busy.length;
    if (group.length > free && group.length > 2) group.splice(1, 0, group.pop());   // highest, lowest, then the rest
    for (const n of group.slice(0, Math.max(0, free))) busy.push(n.t1);
    out.push(...group);
    i = j;
  }
  return out;
}

function varint(out, d) {
  do { let b = d & 0x7f; d >>>= 7; if (d) b |= 0x80; out.push(b); } while (d);
}

// The firmware counts a wait in 16 bits (65,535 ticks, about 4.5 minutes). A longer wait is
// split with a harmless filler: "release" on a voice that is already silent (or, if all four
// are sounding, a restart of voice 0's note).
const MAX_DELTA = 65535;
function writeEvents(out, events, from) {
  let now = from, resumed = from === 0;
  const sounding = new Array(VOICES).fill(null);
  // starting mid-song: first restart the notes that are already sounding at that tick
  const resume = () => { resumed = true; for (let v = 0; v < VOICES; v++) if (sounding[v] !== null) { varint(out, 0); out.push(0x80 | v, sounding[v]); } };
  for (const e of events) {
    if (e.t < from) { sounding[e.v] = e.on ? e.note : null; continue; }
    if (!resumed) resume();
    while (e.t - now > MAX_DELTA) {
      varint(out, MAX_DELTA); now += MAX_DELTA;
      const idle = sounding.indexOf(null);
      if (idle >= 0) out.push(idle); else out.push(0x80, sounding[0]);
    }
    varint(out, e.t - now); now = e.t;
    if (e.on) out.push(0x80 | e.v, e.note); else out.push(e.v);
    sounding[e.v] = e.on ? e.note : null;
  }
  if (!resumed) resume();
  varint(out, 0); out.push(0xff);
  return now;
}

// Encode placed notes as the byte stream the firmware reads.
export function encode(placed) {
  const ev = [];
  for (const n of placed) {
    ev.push({ t: n.t0, on: true, v: n.voice, note: n.note });
    ev.push({ t: n.t1, on: false, v: n.voice });
  }
  // offs before ons at the same tick, so a voice can be reused immediately
  ev.sort((a, b) => a.t - b.t || (a.on - b.on));
  const out = [];
  const now = writeEvents(out, ev, 0);
  return { bytes: Uint8Array.from(out), lengthTicks: now, events: ev };
}

// The same song from a later tick on (the player uses it to switch firmware without starting over).
export function encodeFrom(events, fromTick) {
  const out = [];
  writeEvents(out, events, fromTick);
  return Uint8Array.from(out);
}

// Whole pipeline: MIDI bytes -> song bytes + facts shown on the page.
export function convert(bytes, maxBytes = Infinity) {
  const { notes, drums, name, tracks, noEnd } = midiToNotes(bytes);
  if (!notes.length) { const e = new Error(drums ? 'drums only' : 'no notes'); e.code = drums ? 'DRUMS_ONLY' : 'NO_NOTES'; throw e; }
  const { placed, dropped, cut } = allocate(notes);
  const folded = placed.filter(n => n.moved).length;   // count only notes that are played
  let { bytes: song, lengthTicks, events } = encode(placed);
  let truncatedAt = null, kept = placed.length;
  if (song.length > maxBytes) {                       // too long for flash: keep the start
    const keep = placed;
    let lo = 0, hi = keep.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (encode(keep.slice(0, mid)).bytes.length <= maxBytes) lo = mid; else hi = mid - 1; }
    ({ bytes: song, lengthTicks, events } = encode(keep.slice(0, lo)));
    truncatedAt = lengthTicks * TICK_S;
    kept = lo;
  }
  return {
    song, events, name, tracks, drums, folded, kept, noEnd,
    notes: notes.length, placed: placed.length, dropped: dropped.length, cut: cut.length,
    seconds: lengthTicks * TICK_S, truncatedAt,
  };
}

// Arduino-ready header for people who build the sketch themselves.
export function songHeader(song, title = 'song') {
  const rows = [];
  for (let i = 0; i < song.length; i += 16) rows.push('  ' + Array.from(song.slice(i, i + 16), b => '0x' + b.toString(16).padStart(2, '0')).join(', '));
  return '// ' + title.replace(/[\r\n]/g, ' ') + ' — generated by Drawer Organ (tools/song.js)\n' +
    '#pragma once\n#include <avr/pgmspace.h>\n' +
    'const uint8_t SONG[' + song.length + '] PROGMEM = {\n' + rows.join(',\n') + '\n};\n';
}
