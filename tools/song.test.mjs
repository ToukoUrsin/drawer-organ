// node --test tools/  — quick checks of the song converters (no emulator, no compiler needed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convert, encodeFrom, VOICES } from '../web/src/song.js';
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
