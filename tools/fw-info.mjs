// Reads the built ELF files and writes firmware/hex/firmware.json:
// where the SONG array sits in flash (so the page can swap songs), its capacity,
// the sound interrupt's address, and flash use. Usage: node tools/fw-info.mjs [nm] [core] [gcc]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [nm = 'nm', core = '', gcc = ''] = process.argv.slice(2);
function sym(elf, name) {
  const lines = execFileSync(nm, ['-S', elf]).toString().split('\n');
  for (const l of lines) {
    const p = l.trim().split(/\s+/);
    if (p.length === 4 && (p[3] === name || p[3] === '_ZL' + name.length + name)) return { addr: parseInt(p[0], 16), size: parseInt(p[1], 16) };
  }
  return null;
}
function textEnd(elf) {              // highest flash address used = end of .text + .data
  const lines = execFileSync(nm, ['-S', elf]).toString().split('\n');
  const g = n => { const l = lines.find(x => x.trim().endsWith(' ' + n)); return l ? parseInt(l.trim().split(/\s+/)[0], 16) : null; };
  return { etext: g('_etext'), data_start: g('__data_start'), data_end: g('__data_end') };
}
const out = { board: 'arduino:avr:uno', arduino_avr_core: core, avr_gcc: gcc, built_at: new Date().toISOString() };
for (const n of ['DrawerOrgan', 'ToneBaseline', 'PlaytuneBaseline', 'template', 'template_tone', 'template_playtune']) {
  const e = '.build/' + n + '.elf';
  const t = textEnd(e);
  const ram = k => { const s = sym(e, k); return s ? { addr: s.addr - 0x800000, size: s.size } : null; };
  out[n] = { song: sym(e, 'SONG') || sym(e, 'SCORE'), isr_timer1_compa: sym(e, '__vector_11'), flash_bytes: t.etext + (t.data_end - t.data_start),
    ram: { vol: ram('vol'), inc: ram('inc'), toneNote: ram('toneNote'), pt_note_started: ram('pt_note_started') } };
}
out.song_capacity = out.template.song.size;
out.song_capacity_playtune = out.template_playtune.song.size;
writeFileSync('firmware/hex/firmware.json', JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
