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

// Parse MIDI bytes into a flat, sorted list of notes {t0, t1 (ticks), note, track}.
export function midiToNotes(bytes) {
  const midi = new Midi(bytes);
  const notes = [];
  let drums = 0, folded = 0;
  midi.tracks.forEach((tr, ti) => {
    if (tr.channel === 9) { drums += tr.notes.length; return; }   // skip General MIDI drums (channel 10)
    for (const n of tr.notes) {
      if (n.midi < LOW || n.midi > HIGH) folded++;
      const t0 = Math.round(n.time / TICK_S);
      const t1 = Math.max(t0 + 1, Math.round((n.time + n.duration) / TICK_S));
      notes.push({ t0, t1, note: fold(n.midi), track: ti, time: n.time, end: n.time + n.duration });
    }
  });
  notes.sort((a, b) => a.t0 - b.t0 || b.note - a.note);
  return { notes, drums, folded, name: midi.name || '', tracks: midi.tracks.filter(t => t.notes.length).length };
}

// Give every note one of the four voices. A note goes to a free voice, preferring
// the voice whose last note was closest in pitch (keeps melodic lines together).
// If all four are busy, the note is dropped and counted: one pin, four voices, no more.
export function allocate(notes) {
  const busyUntil = new Array(VOICES).fill(-1);
  const lastNote = [72, 64, 55, 48];                  // start like a choir: S, A, T, B
  const placed = [], dropped = [];
  const prev = new Array(VOICES).fill(null);
  for (const n of notes) {
    let best = -1, bestDist = 1e9;
    for (let v = 0; v < VOICES; v++) {
      if (busyUntil[v] > n.t0) continue;
      const d = Math.abs(lastNote[v] - n.note);
      if (d < bestDist) { bestDist = d; best = v; }
    }
    if (best < 0) { dropped.push(n); continue; }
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
  return { placed, dropped };
}

function varint(out, d) {
  do { let b = d & 0x7f; d >>>= 7; if (d) b |= 0x80; out.push(b); } while (d);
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
  let now = 0;
  for (const e of ev) {
    varint(out, e.t - now); now = e.t;
    if (e.on) out.push(0x80 | e.v, e.note); else out.push(e.v);
  }
  varint(out, 0); out.push(0xff);
  return { bytes: Uint8Array.from(out), lengthTicks: now, events: ev };
}

// The same song from a later tick on (the player uses it to switch firmware without starting over).
export function encodeFrom(events, fromTick) {
  const out = [];
  let now = fromTick;
  for (const e of events) {
    if (e.t < fromTick) continue;
    varint(out, e.t - now); now = e.t;
    if (e.on) out.push(0x80 | e.v, e.note); else out.push(e.v);
  }
  varint(out, 0); out.push(0xff);
  return Uint8Array.from(out);
}

// Whole pipeline: MIDI bytes -> song bytes + facts shown on the page.
export function convert(bytes, maxBytes = Infinity) {
  const { notes, drums, folded, name, tracks } = midiToNotes(bytes);
  if (!notes.length) { const e = new Error(drums ? 'drums only' : 'no notes'); e.code = drums ? 'DRUMS_ONLY' : 'NO_NOTES'; throw e; }
  const { placed, dropped } = allocate(notes);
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
    song, events, name, tracks, drums, folded, kept,
    notes: notes.length, placed: placed.length, dropped: dropped.length,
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
