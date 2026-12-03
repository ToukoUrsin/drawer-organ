// node --test tools/  — quick checks of the song converters (no emulator, no compiler needed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convert, encodeFrom, VOICES, TICK_S } from '../web/src/song.js';
import { playtuneScore } from './make-playtune-score.mjs';
import { midiToNotes } from '../web/src/song.js';

const sources = JSON.parse(readFileSync(new URL('../songs/sources.json', import.meta.url)));
const midi = (s) => readFileSync(new URL('../songs/' + s.file, import.meta.url));

test('every carol converts; notes are placed or counted as dropped', () => {
  for (const s of sources) {
    const c = convert(midi(s));
    assert.equal(c.placed + c.dropped, c.notes);
    assert.equal(c.song[c.song.length - 1], 0xff);
    // never more than four voices sounding
    let on = 0, most = 0;
    for (const e of c.events) { on += e.on ? 1 : -1; most = Math.max(most, on); }
    assert.ok(most <= VOICES);
  }
});

test('encodeFrom(events, 0) gives the same bytes as the whole song', () => {
  const c = convert(midi(sources[0]));
  assert.deepEqual(encodeFrom(c.events, 0), c.song);
});

test('a song too big for flash keeps its start and reports how many notes fit', () => {
  const c = convert(midi(sources[0]), 300);
  assert.ok(c.song.length <= 300);
  assert.ok(c.truncatedAt > 0 && c.kept > 0 && c.kept < c.placed);
});

test('Playtune score: at most 3 voices, ends with 0xF0', () => {
  for (const s of sources) {
    const p = playtuneScore(midiToNotes(midi(s)).notes);
    assert.equal(p.bytes[p.bytes.length - 1], 0xf0);
    assert.ok(p.placed.every((n) => n.voice >= 0 && n.voice < 3));
  }
});

// ---- edge cases a stranger's MIDI file can hit ----
const vlq = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
// notes: [startBeat, lengthBeats, midiNote]; 480 ticks per beat, 120 bpm (0.5 s per beat)
function makeMidi(notes, division = 480) {
  const ev = [];
  for (const [s, l, n] of notes) { ev.push([Math.round(s * 480), 0x90, n, 100]); ev.push([Math.round((s + l) * 480), 0x80, n, 0]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const tr = []; let now = 0;
  for (const [t, st, n, v] of ev) { tr.push(...vlq(t - now), st, n, v); now = t; }
  tr.push(0, 0xff, 0x2f, 0);
  const u32 = (x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, (division >> 8) & 255, division & 255,
    0x4d, 0x54, 0x72, 0x6b, ...u32(tr.length), ...tr]);
}
// read the firmware byte stream back: [{t, cmd, note}]
function decode(song) {
  const out = []; let i = 0, t = 0;
  for (;;) {
    let d = 0, sh = 0, b;
    do { b = song[i++]; d |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80);
    assert.ok(d <= 65535, 'a wait the firmware cannot hold: ' + d);
    t += d;
    const cmd = song[i++];
    if (cmd === 0xff) return out;
    out.push({ t, cmd, note: cmd & 0x80 ? song[i++] : null });
  }
}

test('SMPTE timing and cut-off files are refused with a clear code', () => {
  assert.throws(() => convert(makeMidi([[0, 1, 60]], 0xe728)), { code: 'SMPTE' });
  assert.throws(() => convert(makeMidi([[0, 1, 60], [1, 1, 62]]).slice(0, 30)), { code: 'TRUNCATED' });
  assert.throws(() => convert(Uint8Array.from([1, 2, 3])), { code: 'UNREADABLE' });
});

test('a rest longer than the firmware can wait (4.5 min) is split, and the next note still comes on time', () => {
  const c = convert(makeMidi([[0, 1, 60], [600, 1, 64]]));         // second note at 300 s
  const ev = decode(c.song);
  const on = ev.filter((e) => e.cmd & 0x80 && e.note === 64);
  assert.equal(on.length, 1);
  assert.ok(Math.abs(on[0].t - Math.round(300 / TICK_S)) <= 1);
  assert.deepEqual(decode(encodeFrom(c.events, 0)), ev);
});

test('notes moved by octaves are counted only if they are played', () => {
  // a five-note chord: four fit; the top and the bass are kept, so the bass (MIDI 12, out of range)
  // is played an octave up and counted as moved, and an inner note is dropped
  const c = convert(makeMidi([[0, 2, 72], [0, 2, 67], [0, 2, 64], [0, 2, 60], [0, 2, 12]]));
  assert.equal(c.dropped, 1);
  assert.equal(c.placed, 4);
  assert.equal(c.folded, 1);
  // a low note arriving under a held four-note chord takes an inner voice instead of being dropped
  const d = convert(makeMidi([[0, 4, 72], [0, 4, 67], [0, 4, 64], [0, 4, 60], [1, 2, 12]]));
  assert.equal(d.dropped, 0);
  assert.equal(d.cut, 1);
  assert.equal(d.folded, 1);
});

test('starting mid-song restarts the notes already sounding, so a firmware switch has no gap', () => {
  const c = convert(makeMidi([[0, 4, 60], [0, 4, 64], [1, 1, 72]]));   // 2 s chord, a note at 0.5 s
  const from = Math.round(0.25 / TICK_S);                                // in the middle of the chord, before the 72
  const ev = decode(encodeFrom(c.events, from));
  const first = ev.filter((e) => e.t === 0 && e.cmd & 0x80).map((e) => e.note).sort();
  assert.deepEqual(first, [60, 64]);
  assert.ok(ev.some((e) => e.note === 72 && e.t === Math.round(0.5 / TICK_S) - from));
});

test('carols have proper track ends; a type-0 file counts as one track', () => {
  for (const s of sources) assert.equal(convert(midi(s)).noEnd, 0);
  const c = convert(makeMidi([[0, 1, 60], [0, 1, 64]]));
  assert.equal(c.tracks, 1);
  assert.equal(c.noEnd, 0);
});

test('a track missing its end event is flagged; fewer tracks than declared is cut off', () => {
  const m = makeMidi([[0, 1, 60], [1, 1, 62]]);
  // drop the final FF 2F 00 and fix the track length
  const cut = m.slice(0, m.length - 3);
  const len = ((cut[18] << 24) >>> 0) + (cut[19] << 16) + (cut[20] << 8) + cut[21] - 3;
  cut[18] = len >>> 24; cut[19] = (len >> 16) & 255; cut[20] = (len >> 8) & 255; cut[21] = len & 255;
  assert.equal(convert(cut).noEnd, 1);
  const two = m.slice(); two[11] = 2;          // header says 2 tracks, file has 1
  assert.throws(() => convert(two), (e) => e.code === 'TRUNCATED');
});

test('a chord with more than four notes keeps its top and bass; type 2 files are refused', async () => {
  const { allocate } = await import('../web/src/song.js');
  const chord = [67, 64, 60, 55, 52, 48].map((note) => ({ t0: 0, t1: 100, note }));
  const { placed, dropped } = allocate(chord);
  const kept = placed.map((n) => n.note).sort((a, b) => a - b);
  assert.equal(placed.length, 4);
  assert.equal(dropped.length, 2);
  assert.ok(kept.includes(48) && kept.includes(67), 'kept ' + kept);
  const b = new Uint8Array(readFileSync('songs/adeste-fideles.mid'));
  b[9] = 2;
  assert.throws(() => midiToNotes(b), (e) => e.code === 'FORMAT');
});

test('a melody over a held four-note chord takes an inner voice instead of being dropped', () => {
  const c = convert(makeMidi([[0, 8, 48], [0, 8, 55], [0, 8, 60], [0, 8, 64], [1, 1, 67], [2, 1, 69], [3, 1, 71], [4, 2, 72]]));
  assert.equal(c.dropped, 0);
  assert.equal(c.placed, 8);
  assert.ok(c.cut >= 1);
});
