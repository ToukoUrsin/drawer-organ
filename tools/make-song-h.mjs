// Usage: node tools/make-song-h.mjs songs/adeste-fideles.mid [--pad BYTES] [--out file]
// Writes an Arduino song.h for the given MIDI (default: both sketches' song.h).
import { readFileSync, writeFileSync } from 'node:fs';
import { convert, songHeader } from '../web/src/song.js';
const args = process.argv.slice(2);
const mid = args[0] || 'songs/adeste-fideles.mid';
const pad = args.includes('--pad') ? +args[args.indexOf('--pad') + 1] : 0;
const outs = args.includes('--out') ? [args[args.indexOf('--out') + 1]]
  : ['firmware/DrawerOrgan/song.h', 'firmware/ToneBaseline/song.h'];
const r = convert(readFileSync(mid));
let bytes = r.song;
if (pad) { if (bytes.length > pad) throw new Error('song too long'); const b = new Uint8Array(pad); b.set(bytes); bytes = b; }
for (const o of outs) writeFileSync(o, songHeader(bytes, mid.split('/').pop() + (pad ? ' (padded to ' + pad + ' bytes so the page can swap songs)' : '')));
console.log(mid, r.song.length, 'bytes,', r.seconds.toFixed(1), 's,', r.placed, 'notes placed,', r.dropped, 'dropped');
