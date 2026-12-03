// main.js — the page. Plays songs on the emulated Uno (worker.js), converts MIDI files,
// and draws the measured numbers. Every number on the page comes from numbers.json.
import '@wokwi/elements/dist/esm/arduino-uno-element.js';
import '@wokwi/elements/dist/esm/led-element.js';
import '@wokwi/elements/dist/esm/buzzer-element.js';
import { convert, songHeader, encodeFrom, TICK_S } from './song.js';
import { parseHex, patchSong, toHex, AUDIO_RATE } from './emu.js';
import numbers from '../../numbers.json';
import fw from '../../firmware/hex/firmware.json';
import sources from '../../songs/sources.json';

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('en-US');
const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const total = (s) => clock(Math.round(s));          // a song's length, rounded the same way everywhere
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const VOICE = ['#D2352B', '#D9A20F', '#2E9444', '#2D5BC9'];
const SHORT = { 'adeste-fideles': 'O Come, All Ye Faithful', 'first-noel': 'The First Noel', 'it-came-upon': 'It Came Upon the Midnight Clear', 'good-king-wenceslas': 'Good King Wenceslas' };
const FIRMWARE = {
  organ: { hex: 'template', isrWord: 22, info: fw.template },
  tone: { hex: 'template_tone', isrWord: 14, info: fw.template_tone },
};

// ---------- the scene: board, piezo, LEDs, wires ----------
const SW = 600, SH = 304;
function drawWires() {
  const svg = $('wires');
  const at = (el, pin) => { const p = el.pinInfo.find((q) => q.name === pin); return [parseFloat(el.style.left) + p.x, parseFloat(el.style.top) + p.y]; };
  const uno = $('uno'), bz = $('buzzer');
  const leds = [0, 1, 2, 3].map((i) => $('led' + i));
  const RAIL = 296;
  const parts = [];
  const wire = (d, color, w = 3) => parts.push('<path d="' + d + '" stroke="' + color + '" stroke-width="' + w + '"/>');
  const resistor = (x, y, bands) => parts.push('<g transform="translate(' + x + ' ' + y + ')"><rect x="-5" y="-13" width="10" height="26" rx="5" fill="#DCCBA8" stroke="rgba(60,50,30,.35)" stroke-width=".8"/>' +
    bands.map((c, i) => '<rect x="-5" y="' + (-8 + i * 5) + '" width="10" height="2.6" fill="' + c + '"/>').join('') + '</g>');
  const ground = 'rgba(28,27,24,.55)';
  // ground rail along the bottom
  const [gx, gy] = at(uno, 'GND.2');
  const cath = leds.map((l) => at(l, 'C'));
  wire('M' + gx + ' ' + gy + 'V' + RAIL + 'H' + cath[3][0], ground, 2.5);
  for (const [x, y] of cath) wire('M' + x + ' ' + y + 'V' + RAIL, ground, 2.5);
  const [b1x, b1y] = at(bz, '1');
  wire('M' + b1x + ' ' + b1y + 'V' + RAIL, ground, 2.5);
  // signal wires, nested so none cross: pin 3 -> piezo, pins 4..7 -> LEDs 1..4
  // pin 3 -> resistor -> the piezo's red (+) lead: run down the right of the piezo and hook into the lead's tip
  const [p3x, p3y] = at(uno, '3'), [b2x, b2y] = at(bz, '2');
  const k = $('scene').getBoundingClientRect().width / SW || 1;
  const side = Math.round(parseFloat(bz.style.left) + bz.getBoundingClientRect().width / k + 6);
  wire('M' + p3x + ' ' + p3y + 'V74H' + side + 'V' + (b2y + 10) + 'H' + b2x + 'V' + b2y, '#1C1B18');
  for (let v = 0; v < 4; v++) {
    const [px, py] = at(uno, String(4 + v)), [ax, ay] = at(leds[v], 'A');
    wire('M' + px + ' ' + py + 'V' + (60 - v * 14) + 'H' + ax + 'V' + ay, VOICE[v]);
    resistor(ax, 118, ['#D33', '#D33', '#7A4A22']);                     // 220 ohm: red red brown
    parts.push('<text class="lbl" x="' + (ax + 6) + '" y="228">' + (v + 1) + '</text>');
  }
  resistor(side, 118, ['#D33', '#D33', '#7A4A22']);                     // 220 ohm: red red brown
  svg.innerHTML = parts.join('');
}
function fitScene() {
  const wrap = $('sceneWrap'), w = wrap.clientWidth, k = Math.min(1.05, w / SW);
  $('scene').style.transform = 'translate(' + Math.max(0, (w - SW * k) / 2) + 'px,0) scale(' + k + ')';
  wrap.style.height = SH * k + 'px';
}
new ResizeObserver(fitScene).observe($('sceneWrap'));
Promise.all(['wokwi-arduino-uno', 'wokwi-led', 'wokwi-buzzer'].map((n) => customElements.whenDefined(n))).then(() => {
  for (const el of document.querySelectorAll('wokwi-arduino-uno, wokwi-led, wokwi-buzzer')) el.tabIndex = -1;   // a drawing, not a control
  requestAnimationFrame(drawWires);
});
for (const x of document.querySelectorAll('.switch button')) x.tabIndex = x.getAttribute('aria-checked') === 'true' ? 0 : -1;
fitScene();

function setLeds(bits) { for (let v = 0; v < 4; v++) $('led' + v).value = !!(bits & (1 << v)); }

// ---------- firmware + songs ----------
const hexCache = {};
function loadHex(name) {
  return (hexCache[name] ||= fetch('/fw/' + name + '.hex').then((r) => { if (!r.ok) throw new Error('firmware download failed'); return r.text(); }).then(parseHex));
}
const songCache = {};
function loadPreset(id) {
  const s = sources.find((x) => x.id === id);
  return (songCache[id] ||= fetch('/songs/' + s.file).then((r) => r.arrayBuffer()).then((b) => ({ ...convert(new Uint8Array(b), fw.song_capacity), title: SHORT[id], meta: 'public domain, Mutopia Project', id })));
}

let mode = 'organ';
let current = null;   // the song in the player: {song, seconds, title, meta, ...}

// ---------- audio ----------
let ctx = null, input = null, analyser = null, gain = null;
// tone() swings the pin fully on and off, about 3.4x the level of four mixed voices;
// match loudness so the comparison is about the notes, not the volume
function levelFor(m) { if (gain) gain.gain.value = m === 'organ' ? 0.5 : 0.15; }
function ensureAudio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 30;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
  gain = ctx.createGain(); gain.gain.value = 0.5;
  analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
  hp.connect(lp).connect(gain).connect(analyser).connect(ctx.destination);
  input = hp;
}

const worker = new Worker('/worker.js');
worker.onerror = () => {
  playId++; stopAudio(); delete $('play').dataset.loading; setPlaying(false);
  status('Could not start the emulated chip (worker.js did not load). Reload the page to try again.');
};
// ?film: for screen capture on a virtual clock. The page's clock drives LEDs and time and the scope
// reads the rendered samples; no sound plays (the film adds the same audio, rendered offline).
const FILM = new URLSearchParams(location.search).has('film');
const nowS = () => (FILM ? performance.now() / 1000 : ctx.currentTime);
let pb = null;        // the playback in progress
let playId = 0;
let resumeAt = 0;     // where Stop left the song, so Play carries on from there

// switching firmware mid-song: the old firmware's audio (already scheduled a few seconds ahead) keeps
// playing while the new one warms up, and the new one takes over at the same point in the song
async function play(from = 0, switching = false) {
  const id = ++playId;
  const old = switching && pb ? (pb.started ? pb : pb.carry) : null;
  if (old) worker.postMessage({ type: 'stop' });
  else stopAudio();
  setPlaying(true);
  if (!old) {
    $('play').dataset.loading = '';
    if (current && current === mine) $('playMine').textContent = 'Starting…';
    status('Starting the chip…');
  } else status('Loading the ' + (mode === 'organ' ? 'Drawer Organ' : 'tone()') + ' firmware. The old one plays until it takes over…');
  try {
    ensureAudio();
    await ctx.resume();
    const f = FIRMWARE[mode];
    if (!old) levelFor(mode);
    const base = await loadHex(f.hex);
    if (!current) current = await loadPreset('adeste-fideles');
    if (id !== playId) return;
    // the new firmware gets the rest of the song, from the tick where it will take over
    const lead = old ? Math.max(0, Math.min(1.5, old.nextT - nowS() - 0.15)) : 0;
    const startAt = old ? nowS() + lead : 0;
    if (old && old.segs[0]) from = old.segs[0].songT + Math.max(0, startAt - old.segs[0].at);
    const fromTick = from > 0.05 && from < current.seconds - 0.2 ? Math.floor(from / TICK_S) : 0;
    const song = fromTick ? encodeFrom(current.events, fromTick) : current.song;
    const offset = fromTick * TICK_S;
    const flash = patchSong(base, f.info.song.addr, fw.song_capacity, song);
    const len = current.seconds - offset + 0.4;
    pb = { id, mode, offset, total: len, chunks: [], segs: [], leds: [], srcs: [], started: false, ended: false, rendered: 0, nextT: 0, speed: 0, startAt, carry: old };
    worker.postMessage({ type: 'load', flash: flash.buffer, isrWord: f.isrWord, seconds: len, id, ahead: 4 }, [flash.buffer]);
  } catch (e) {
    delete $('play').dataset.loading;
    setPlaying(false);
    status('Could not start: ' + e.message + '. Reload the page to try again.');
  }
}

worker.onmessage = (e) => {
  const m = e.data;
  if (!pb || m.id !== pb.id) return;
  if (m.type === 'end') { pb.ended = true; if (!pb.started) startPlayback(); return; }
  const buf = ctx.createBuffer(1, m.samples.length, AUDIO_RATE);
  buf.copyToChannel(m.samples, 0);
  pb.chunks.push({ buf, t: m.t, leds: m.leds });
  pb.rendered = m.t + buf.duration;
  pb.speed = m.speed;
  if (pb.started) { flush(); return; }
  // wait until enough is ready that playback will not run dry (slow devices)
  const s = Math.max(m.speed, 0.05);
  const need = Math.min(pb.total, s >= 1.2 ? 0.5 : 0.5 + (pb.total - pb.rendered) * (1 / s - 1) * 1.1);
  if (need > 3.5) worker.postMessage({ type: 'allow', upTo: need + 4 });     // slow device: buffer more first
  if (pb.rendered >= need) startPlayback();
  else if (!pb.carry) status('Warming up the chip… ' + Math.min(99, Math.round((100 * pb.rendered) / need)) + '%');
};

function startPlayback() {
  pb.started = true;
  delete $('play').dataset.loading;
  pb.nextT = Math.max(nowS() + 0.08, pb.startAt || 0);
  const o = pb.carry;
  if (o) {                                   // hand over from the old firmware at nextT
    for (const s of o.srcs) { try { s.stop(pb.nextT); } catch {} }
    pb.leds = o.leds.filter((l) => l[0] < pb.nextT);
    pb.leds.push([pb.nextT, 0]);               // the new firmware starts with its LEDs dark (tone() never lights them)
    pb.segs = o.segs.filter((s) => s.at < pb.nextT);
    if (o.film) pb.film = o.film.filter((c) => c.at < pb.nextT);
    pb.carry = null;
    if (gain) gain.gain.setValueAtTime(pb.mode === 'organ' ? 0.5 : 0.15, pb.nextT);
    pb.modeAt = pb.nextT;
  } else document.body.dataset.playing = pb.mode;
  setPlaying(true);
  status(pb.mode === 'organ'
    ? 'The real firmware is running on an emulated ATmega328P. Each LED is one voice.'
    : 'tone() can sound one note at a time, so it plays the highest one. Its LEDs stay dark.');
  if (pb.speed && pb.speed < 1) status('This device runs the emulated chip at ' + pb.speed.toFixed(1) + '× real time, so playback may pause.');
  flush();
}

function flush() {
  while (pb.chunks.length) {
    const c = pb.chunks.shift();
    if (pb.nextT < nowS() + 0.02) pb.nextT = nowS() + 0.06;  // ran dry: carry on
    if (FILM) (pb.film ||= []).push({ at: pb.nextT, s: c.buf.getChannelData(0), mode: pb.mode });
    else {
      const src = ctx.createBufferSource();
      src.buffer = c.buf; src.connect(input); src.start(pb.nextT);
      pb.srcs.push(src);
      src.onended = () => { const i = pb ? pb.srcs.indexOf(src) : -1; if (i >= 0) pb.srcs.splice(i, 1); };
    }
    pb.segs.push({ at: pb.nextT, t: c.t, songT: pb.offset + c.t, w: pb.id, dur: c.buf.duration });
    for (const [lt, bits] of c.leds) pb.leds.push([pb.nextT + (lt - c.t), bits]);
    pb.nextT += c.buf.duration;
  }
}

function stopAudio() {
  worker.postMessage({ type: 'stop' });
  for (const p of [pb, pb?.carry]) if (p) for (const s of p.srcs) { try { s.stop(); } catch {} }
  pb = null;
  delete document.body.dataset.playing;
  delete $('play').dataset.loading;
  setLeds(0);
  $('buzzer').hasSignal = false;
}
function stop() {
  const at = pb && pb.started ? position() : 0;
  playId++; stopAudio(); setPlaying(false);
  resumeAt = current && at > 0.5 && at < current.seconds - 0.5 ? at : 0;
  status(resumeAt ? 'Stopped at ' + clock(resumeAt) + '. Play carries on from there.' : '');
}

window.__drawerOrgan = () => ({ audioTime: ctx?.currentTime, state: ctx?.state, segs: pb?.segs.length, nextT: pb?.nextT, speed: pb?.speed, rendered: pb?.rendered, queued: pb?.chunks.length });
function setPlaying(on) {
  $('play').setAttribute('aria-pressed', on ? 'true' : 'false');
  $('play').setAttribute('aria-label', on ? 'Stop' : 'Play');
  $('playMine').textContent = on && mine && current === mine ? 'Stop' : 'Play it on the Uno';
}
function status(t) { $('status').textContent = t; }

// one loop for LEDs, clock and scope
const scope = $('scope'), sctx = scope.getContext('2d');
let wave = null;
function frame() {
  const P = pb && (pb.started ? pb : pb.carry);   // while a firmware switch warms up, the old one carries on
  if (P) {
    const now = nowS();
    let bits = null;
    while (P.leds.length && P.leds[0][0] <= now) bits = P.leds.shift()[1];
    if (bits !== null) setLeds(bits);
    while (P.segs.length > 1 && P.segs[1].at <= now) P.segs.shift();
    const seg = P.segs[0];
    if (seg && seg.w === pb.id && P === pb && now - (P.lastAllow || 0) > 0.5) { P.lastAllow = now; worker.postMessage({ type: 'allow', upTo: seg.t + Math.max(0, now - seg.at) + 4 }); }
    if (seg) $('time').textContent = clock(Math.max(0, Math.min(Math.round(current.seconds), seg.songT + Math.max(0, now - seg.at)))) + ' / ' + total(current.seconds);
    if (P === pb && pb.modeAt && now >= pb.modeAt) { document.body.dataset.playing = pb.mode; pb.modeAt = 0; }
    $('buzzer').hasSignal = now >= P.segs[0]?.at;
    if (P === pb && pb.ended && !pb.chunks.length && now > pb.nextT + 0.05) { stop(); resumeAt = 0; $('time').textContent = total(current.seconds); status('End of the song. A real Uno starts it again after a short pause.'); }
  }
  drawScope();
  requestAnimationFrame(frame);
}
function filmWave(now) {
  const P = pb.started ? pb : pb.carry;
  const f = P.film || [];
  while (f.length > 1 && f[1].at <= now) f.shift();
  const c = f[0];
  if (!c || now < c.at) return false;
  const n = wave.length, i0 = Math.max(0, Math.min(c.s.length - n, Math.round((now - c.at) * AUDIO_RATE) - n));
  let m = 0;
  for (let i = 0; i < n; i++) m += c.s[i0 + i];
  m /= n;
  const g = (c.mode || P.mode) === 'organ' ? 0.5 : 0.15;
  for (let i = 0; i < n; i++) wave[i] = (c.s[i0 + i] - m) * g;
  return true;
}
function drawScope() {
  const dpr = devicePixelRatio || 1, w = scope.clientWidth, h = scope.clientHeight;
  if (scope.width !== Math.round(w * dpr)) { scope.width = Math.round(w * dpr); scope.height = Math.round(h * dpr); }
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sctx.clearRect(0, 0, w, h);
  sctx.strokeStyle = 'rgba(28,27,24,.12)'; sctx.lineWidth = 1;
  sctx.beginPath(); sctx.moveTo(0, h / 2 + 0.5); sctx.lineTo(w, h / 2 + 0.5); sctx.stroke();
  const P = pb && (pb.started ? pb : pb.carry);
  if (!analyser || !P) return;
  wave ||= new Float32Array(analyser.fftSize);
  if (FILM) { if (!filmWave(nowS())) return; } else analyser.getFloatTimeDomainData(wave);
  // start at a rising zero crossing so the trace holds still
  let s0 = 0;
  for (let i = 1; i < wave.length / 2; i++) if (wave[i - 1] < 0 && wave[i] >= 0) { s0 = i; break; }
  const n = Math.min(900, wave.length - s0);
  sctx.strokeStyle = '#1C1B18'; sctx.lineWidth = 1.6; sctx.lineJoin = 'round';
  sctx.beginPath();
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = h / 2 - wave[s0 + i] * h * 1.6; i ? sctx.lineTo(x, y) : sctx.moveTo(x, y); }
  sctx.stroke();
}
requestAnimationFrame(frame);

// ---------- controls ----------
$('play').addEventListener('click', () => ($('play').getAttribute('aria-pressed') === 'true' ? stop() : play(resumeAt)));
// arrow keys move between the two firmware buttons, like any radio group
$('mOrgan').parentElement.addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const other = document.querySelector('.switch button[aria-checked="false"]');
  other.click(); other.focus();
});
for (const b of document.querySelectorAll('.switch button')) {
  b.addEventListener('click', () => {
    if (mode === b.dataset.mode) return;
    mode = b.dataset.mode;
    for (const x of document.querySelectorAll('.switch button')) { x.setAttribute('aria-checked', String(x === b)); x.tabIndex = x === b ? 0 : -1; }
    if (pb || $('play').getAttribute('aria-pressed') === 'true') play(position(), true);
  });
}
function showInPlayer(s) {
  current = s;
  resumeAt = 0;
  $('songTitle').textContent = s.title;
  $('songMeta').textContent = s.meta;
  $('time').textContent = '0:00 / ' + total(s.seconds);
}
// where the song is now (seconds), so a firmware switch carries on from there
function position() {
  if (!pb || !pb.started || !pb.segs[0]) return 0;
  const seg = pb.segs[0];
  return seg.songT + Math.max(0, nowS() - seg.at);
}

// ---------- your song ----------
let mine = null, urls = [];
function slug(name) { return (name.replace(/\.(mid|midi)$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song').slice(0, 40); }
function showError(t) { $('err').textContent = t; $('err').hidden = !t; if (t) $('result').hidden = true; }

async function useMidi(bytes, name, meta) {
  showError('');
  let c;
  try { c = convert(bytes, fw.song_capacity); }
  catch (e) {
    showError(e.code === 'DRUMS_ONLY' ? 'That file only has drum notes (MIDI channel 10). Drawer Organ plays pitched notes, so there is nothing for it to play.'
      : e.code === 'NO_NOTES' ? 'That MIDI file has no notes in it.'
      : e.code === 'SMPTE' ? 'That MIDI file counts time in video frames (SMPTE), not beats. Export it again with normal (PPQ) timing.'
      : e.code === 'FORMAT' ? 'That is a type 2 MIDI file (several separate songs in one file). Save it as type 0 or 1 and try again.'
      : e.code === 'TRUNCATED' ? 'That MIDI file is cut off before its end (an incomplete download?). Try the file again.'
      : 'That file could not be read as MIDI. Try a standard .mid file (type 0 or 1).');
    return;
  }
  mine = { ...c, title: name, meta };
  setPlaying($('play').getAttribute('aria-pressed') === 'true');
  for (const u of urls) URL.revokeObjectURL(u);
  const base = await loadHex('template');
  const flash = patchSong(base, fw.template.song.addr, fw.song_capacity, c.song);
  const hex = new Blob([toHex(flash, fw.template.flash_bytes)], { type: 'text/plain' });
  const h = new Blob([songHeader(c.song, name)], { type: 'text/plain' });
  urls = [URL.createObjectURL(hex), URL.createObjectURL(h)];
  const sl = slug(name);
  $('dlHex').href = urls[0]; $('dlHex').download = sl + '.hex';
  $('dlH').href = urls[1]; $('dlH').download = 'song.h';
  $('resName').textContent = name;
  const placedCount = c.truncatedAt != null ? c.kept : c.notes - c.dropped;
  $('facts').innerHTML = '';
  const fact = (b, t) => { const s = document.createElement('span'); const bb = document.createElement('b'); bb.textContent = b; s.append(bb, ' ' + t); $('facts').append(s); };
  fact(nf.format(placedCount), placedCount === 1 ? 'note' : 'notes');
  fact(total(c.seconds), 'long');
  fact(nf.format(c.song.length), 'of ' + nf.format(fw.song_capacity) + ' bytes');
  fact(String(c.tracks), c.tracks === 1 ? 'track' : 'tracks');
  const notes = [];
  if (c.dropped) notes.push(nf.format(c.dropped) + ' ' + (c.dropped === 1 ? 'note was' : 'notes were') + ' left out because four notes were already sounding.');
  if (c.cut) notes.push(nf.format(c.cut) + ' held ' + (c.cut === 1 ? 'note was' : 'notes were') + ' cut short so a higher or lower note could play.');
  if (c.noEnd) notes.push('The file does not end ' + (c.noEnd === 1 ? 'its track' : c.noEnd + ' of its tracks') + ' properly, so it may be cut off. The page plays what it could read.');
  if (c.drums) notes.push(nf.format(c.drums) + ' drum ' + (c.drums === 1 ? 'note' : 'notes') + ' (MIDI channel 10) left out: the organ plays pitched notes only.');
  if (c.folded) notes.push(nf.format(c.folded) + ' ' + (c.folded === 1 ? 'note' : 'notes') + ' outside C1 to C8 moved by octaves into the range the organ plays cleanly.');
  if (c.truncatedAt != null) notes.push('Only the first ' + total(c.seconds) + ' fits in the Uno\'s flash, so ' + nf.format(c.kept) + ' of the ' + nf.format(c.notes - c.dropped) + ' notes are kept.');
  $('resNote').textContent = notes.join(' ');
  $('resNote').hidden = !notes.length;
  $('result').hidden = false;
}

$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 2_000_000) { showError('That file is over 2 MB; MIDI songs are usually under 100 KB.'); return; }
  for (const c of document.querySelectorAll('.chip')) c.setAttribute('aria-pressed', 'false');
  await useMidi(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.(mid|midi)$/i, ''), 'your MIDI file');
  e.target.value = '';
});
const drop = $('drop');
for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const t of ['dragleave', 'drop']) drop.addEventListener(t, () => drop.classList.remove('over'));
// a file dropped anywhere on the page is read too, instead of the browser opening it
for (const t of ['dragover', 'drop']) window.addEventListener(t, (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => { if (!drop.contains(e.target) && e.dataTransfer?.files[0]) takeFile(e.dataTransfer.files[0]); });
drop.addEventListener('drop', async (e) => {
  e.preventDefault();
  takeFile(e.dataTransfer.files[0]);
});
async function takeFile(f) {
  if (!f) return;
  if (f.size > 2_000_000) { showError('That file is over 2 MB; MIDI songs are usually under 100 KB.'); return; }
  await useMidi(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.(mid|midi)$/i, ''), 'your MIDI file');
}
{
  const p = $('presets');
  const lead = document.createElement('span'); lead.className = 'lead'; lead.textContent = 'Or try a carol:';
  p.append(lead);
  for (const s of sources) {
    const b = document.createElement('button');
    b.className = 'chip tape'; b.textContent = SHORT[s.id]; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', async () => {
      for (const c of document.querySelectorAll('.chip')) c.setAttribute('aria-pressed', String(c === b));
      const r = await fetch('/songs/' + s.file);
      await useMidi(new Uint8Array(await r.arrayBuffer()), SHORT[s.id], 'public domain, Mutopia Project');
    });
    p.append(b);
  }
}
$('playMine').addEventListener('click', () => {
  if (!mine) return;
  if ($('play').getAttribute('aria-pressed') === 'true' && current === mine) { stop(); return; }
  showInPlayer(mine);
  document.querySelector('.hero').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  play();
});

// ---------- the numbers ----------
{
  const H = numbers.headline, first = numbers.songs[0];
  const pct = (a, b) => Math.round((100 * a) / b) + '%';
  $('proofSub').textContent = 'Three firmwares played the same ' + H.songs + ' carols (' + total(H.seconds_total) + ' of music) on the emulated chip: Drawer Organ, Playtune (the best-known multi-voice Arduino library, one timer and one pin per voice) and plain tone(). A note counts as started on time when the chip starts it at the right pitch within ' + numbers.heard_window_ms + ' ms of the time in the MIDI file. That is measured in the chip\'s memory, not with a microphone.';
  const of = (n) => nf.format(n) + ' of ' + nf.format(first.midi_notes) + ' notes';
  $('nOrgan').textContent = of(first.organ.notes_heard);
  $('nPt').textContent = of(first.playtune.notes_heard);
  $('nTone').textContent = of(first.tone.notes_heard);
  $('axisEnd').textContent = SHORT[first.id] + ' · ' + total(first.seconds);
  const avg = (f) => numbers.songs.reduce((s, x) => s + f(x), 0) / numbers.songs.length;
  const toneCpu = avg((x) => x.tone.cpu_pct);
  const cpu = (v) => (v < 0.1 ? 'under 0.1%' : v.toFixed(1) + '%');
  const heardCell = (n) => nf.format(n) + ' (' + pct(n, H.notes_total) + ')';
  const rows = [
    ['Notes sounding at once', H.voices, H.playtune_voices, H.baseline_voices],
    ['Pins used for sound', 1, H.playtune_pins, 1],
    ['Notes started on time, all ' + H.songs + ' carols (' + nf.format(H.notes_total) + ')', heardCell(H.organ_notes_heard), heardCell(H.playtune_notes_heard), heardCell(H.tone_notes_heard)],
    ['Latest note start vs the MIDI file', H.organ_timing_max_ms.toFixed(2) + ' ms', H.playtune_timing_max_ms.toFixed(2) + ' ms', H.tone_timing_max_ms.toFixed(2) + ' ms'],
    ['CPU time spent making sound', cpu(H.organ_cpu_pct), cpu(H.playtune_cpu_pct), cpu(toneCpu)],
    ['Firmware size, with “O Come, All Ye Faithful”', nf.format(numbers.firmware_flash_bytes.drawer_organ) + ' B', nf.format(numbers.firmware_flash_bytes.playtune_baseline) + ' B', nf.format(numbers.firmware_flash_bytes.tone_baseline) + ' B'],
  ];
  const t = $('numTable');
  t.innerHTML = '<thead><tr><th scope="col"><span class="sr">Measure</span></th><th scope="col">Drawer Organ</th><th scope="col">Playtune</th><th scope="col">tone()</th></tr></thead>';
  const tb = document.createElement('tbody');
  for (const [k, ...vals] of rows) {
    const tr = document.createElement('tr');
    const th = document.createElement('th'); th.scope = 'row'; th.textContent = k;
    tr.append(th);
    vals.forEach((v, i) => { const td = document.createElement('td'); if (i) td.className = 'base'; td.textContent = v; tr.append(td); });
    tb.append(tr);
  }
  t.append(tb);
  const m = H.minutes_that_fit;
  $('proofFine').innerHTML = '';
  $('proofFine').append('Drawer Organ\'s song format fits about ' + m.min + ' to ' + m.max + ' minutes of music like these carols in the Uno\'s flash (busiest to sparsest). Measured by tools/measure.mjs on commit ' + numbers.commit + ', running the compiled .hex files on ' + numbers.emulator + ' (Arduino AVR core ' + numbers.arduino_avr_core + '). Playtune is Len Shustek\'s library (MIT), unchanged except two added lines that record each note start; its score gives each note the first free of its 3 voices, like its own converter. The tone() version keeps every note the song wants and always plays the highest, the best one voice can do. These are four-part hymns, so four voices can start every note; music with more parts loses notes on Drawer Organ too, and the page says how many. Songs: ');
  numbers.songs.forEach((s, i) => { const a = document.createElement('a'); a.href = s.midi_url; a.textContent = SHORT[s.id]; $('proofFine').append(a, i < numbers.songs.length - 1 ? ', ' : ', public domain, from the Mutopia Project.'); });
  drawTicks();
  new ResizeObserver(drawTicks).observe($('tOrgan'));
}
function drawTicks() {
  const first = numbers.songs[0];
  for (const [id, which] of [['tOrgan', 3], ['tPt', 5], ['tTone', 4]]) {
    const c = $(id), dpr = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (!w) continue;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lane = (h - 12) / 4;
    for (const n of first.notes) {
      const ok = n[which];
      const [t, v] = n;
      const x = 6 + (t / first.seconds) * (w - 12), y = 6 + v * lane;
      g.fillStyle = ok ? (which === 3 ? VOICE[v] : '#1C1B18') : 'rgba(28,27,24,.13)';
      g.fillRect(Math.round(x), y + 1, 2, lane - 2);
    }
  }
}
loadPreset('adeste-fideles').then((s) => { if (!current) showInPlayer(s); });
(window.requestIdleCallback || setTimeout)(() => { loadHex('template'); loadHex('template_tone'); });
