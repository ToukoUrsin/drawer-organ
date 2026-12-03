// make-schematic.mjs — draws web/public/schematic.svg (the wiring, as a schematic).
import { writeFileSync, mkdirSync } from 'node:fs';
const INK = '#1C1B18', MUTE = '#57534A', VOICE = ['#D2352B', '#D9A20F', '#2E9444', '#2D5BC9'];
const W = 640, H = 372, BUS = 596;
const o = [];
const line = (d, w = 2) => o.push('<path d="' + d + '" fill="none" stroke="' + INK + '" stroke-width="' + w + '" stroke-linejoin="round" stroke-linecap="round"/>');
const text = (x, y, s, a = 'start', c = MUTE, size = 12) => o.push('<text x="' + x + '" y="' + y + '" text-anchor="' + a + '" fill="' + c + '" font-size="' + size + '">' + s + '</text>');
const dot = (x, y) => o.push('<circle cx="' + x + '" cy="' + y + '" r="3.2" fill="' + INK + '"/>');
// zigzag resistor from x0 to x0+60 on row y
const resistor = (x0, y, label) => { let d = 'M' + x0 + ' ' + y + 'h12'; for (let i = 0; i < 6; i++) d += 'l3 ' + (i % 2 ? 7 : -7) + 'l3 ' + (i % 2 ? -7 : 7); d += 'h12'; line(d); text(x0 + 30, y - 12, label, 'middle'); };
// LED pointing right at x0..x0+24
const led = (x0, y, c, label) => {
  o.push('<path d="M' + x0 + ' ' + (y - 11) + 'L' + (x0 + 20) + ' ' + y + 'L' + x0 + ' ' + (y + 11) + 'Z" fill="' + c + '" stroke="' + INK + '" stroke-width="2" stroke-linejoin="round"/>');
  line('M' + (x0 + 20) + ' ' + (y - 11) + 'v22');
  line('M' + (x0 + 8) + ' ' + (y - 14) + 'l7 -9m-4 0h4v4M' + (x0 + 15) + ' ' + (y - 13) + 'l7 -9m-4 0h4v4', 1.4);
  text(x0 + 52, y - 8, label);
};
// Uno block
o.push('<rect x="36" y="34" width="150" height="300" rx="8" fill="#FCFCFA" stroke="' + INK + '" stroke-width="2"/>');
text(111, 186, 'Arduino Uno', 'middle', INK, 15);
text(111, 205, 'ATmega328P', 'middle', MUTE, 12);
const rows = [{ pin: 'D3', y: 70 }, { pin: 'D4', y: 132 }, { pin: 'D5', y: 180 }, { pin: 'D6', y: 228 }, { pin: 'D7', y: 276 }];
for (const r of rows) text(176, r.y + 4, r.pin, 'end', INK, 13);
text(111, 324, 'GND', 'middle', INK, 13);
// D3 -> 100 ohm -> piezo -> bus
line('M186 70H232'); resistor(232, 70, '100 Ω'); line('M292 70H384');
o.push('<rect x="384" y="56" width="10" height="28" fill="#FCFCFA" stroke="' + INK + '" stroke-width="2"/><path d="M398 56v28M380 56v28" stroke="' + INK + '" stroke-width="2"/>');
line('M398 70H' + BUS); line('M380 70h4');
text(412, 62, 'piezo (any passive disc)');
// D4..D7 -> 220 ohm -> LED -> bus
rows.slice(1).forEach((r, v) => {
  line('M186 ' + r.y + 'H232'); resistor(232, r.y, '220 Ω'); line('M292 ' + r.y + 'H384');
  led(384, r.y, VOICE[v], 'voice ' + (v + 1));
  line('M404 ' + r.y + 'H' + BUS); dot(BUS, r.y);
});
// ground bus back to the Uno
line('M' + BUS + ' 70V352H111V334'); dot(BUS, 70);
line('M' + (BUS - 12) + ' 352h24M' + (BUS - 7) + ' 358h14M' + (BUS - 2) + ' 364h4');
text(BUS - 16, 346, 'GND', 'end', INK, 13);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" font-family="IBM Plex Mono, ui-monospace, monospace">' +
  '<title>Drawer Organ schematic</title><rect width="100%" height="100%" fill="#FCFCFA"/>' + o.join('') + '</svg>\n';
mkdirSync('web/public', { recursive: true });
writeFileSync('web/public/schematic.svg', svg);
console.log('schematic.svg', svg.length, 'bytes');
