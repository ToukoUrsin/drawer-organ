// emu.js — runs the real Arduino Uno firmware (.hex) on avr8js, an open-source
// ATmega328P emulator (MIT, by Uri Shaked / Wokwi). Nothing about the sound is
// faked: we listen to pin 3 and read the LEDs on pins 4..7.
// Pin 3 is a fast PWM output (62.5 kHz). Emulating every PWM edge is slow, so for the
// Drawer Organ we read the duty the firmware sets in OCR2B (the PWM compare register):
// over each 256-cycle PWM period the pin is high for OCR2B/256 of the time, which is
// exactly what one audio sample is. tone() toggles the pin itself, so there we watch
// the pin's edges directly.
export { default as avr8jsVersion } from './avr8js-version.js';
import { CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portBConfig, portDConfig } from 'avr8js';

export const F_CPU = 16_000_000;
export const BIN = 256;                    // one audio sample per 256 CPU cycles = 62.5 kHz
export const AUDIO_RATE = F_CPU / BIN;

// Intel HEX -> flash bytes (32 KB)
export function parseHex(text) {
  const flash = new Uint8Array(0x8000);
  let base = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith(':')) continue;
    const n = parseInt(line.substr(1, 2), 16), addr = parseInt(line.substr(3, 4), 16), type = parseInt(line.substr(7, 2), 16);
    if (type === 0) for (let i = 0; i < n; i++) flash[base + addr + i] = parseInt(line.substr(9 + i * 2, 2), 16);
    else if (type === 2) base = parseInt(line.substr(9, 4), 16) << 4;
    else if (type === 4) base = parseInt(line.substr(9, 4), 16) << 16;
  }
  return flash;
}

// Flash bytes -> Intel HEX text (for downloading a song-patched firmware)
export function toHex(flash, used = flash.length) {
  const lines = [];
  for (let a = 0; a < used; a += 16) {
    const n = Math.min(16, used - a);
    const rec = [n, (a >> 8) & 255, a & 255, 0, ...flash.slice(a, a + n)];
    const sum = (256 - (rec.reduce((s, b) => s + b, 0) & 255)) & 255;
    lines.push(':' + [...rec, sum].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase());
  }
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}

// Copy song bytes into the firmware's SONG array (address from firmware.json).
export function patchSong(flash, songAddr, capacity, song) {
  if (song.length > capacity) throw new Error('Song is ' + song.length + ' bytes; the Uno has room for ' + capacity + '.');
  const f = flash.slice();
  f.fill(0, songAddr, songAddr + capacity);
  f.set(song, songAddr);
  return f;
}

export class Uno {
  constructor(flash, { isrVectorWord = 22, pwmFromRegister = isrVectorWord === 22 } = {}) {
    this.program = new Uint16Array(flash.buffer.slice(0, 0x8000));
    this.cpu = new CPU(this.program);
    this.timers = [new AVRTimer(this.cpu, timer0Config), new AVRTimer(this.cpu, timer1Config)];
    this.pwm = pwmFromRegister;
    if (pwmFromRegister) {
      this.ocr = 0;
      this.cpu.writeHooks[0xB4] = (val) => { if (val !== this.ocr) { this._edge(this.cpu.cycles); this.ocr = val; } return false; };
    } else this.timers.push(new AVRTimer(this.cpu, timer2Config));
    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.isrVectors = new Set([].concat(isrVectorWord));   // sound interrupt vector(s), for CPU accounting
    this.isrCycles = 0; this.isrCount = 0; this._isrStart = -1;
    // pin 3 (PD3) high-time per 256-cycle bin -> audio
    this.pinHigh = false; this.lastEdge = 0;
    this.bins = []; this.binStart = 0; this.binAcc = new Float64Array(0);
    this.leds = 0; this.ledLog = [];       // [cycle, bits] whenever LEDs change
    this.portD.addListener((value) => {
      const hi = !!(value & 0x08);
      if (!this.pwm && hi !== this.pinHigh) { this._edge(this.cpu.cycles); this.pinHigh = hi; }
      const l = (value >> 4) & 0x0f;
      if (l !== this.leds) { this.leds = l; this.ledLog.push([this.cpu.cycles, l]); }
    });
  }
  // account the time since the last edge to the bins it covers
  _edge(t) {
    const level = this.pwm ? this.ocr / 256 : (this.pinHigh ? 1 : 0);
    if (level) {
      let a = this.lastEdge;
      while (a < t) {
        const bi = Math.floor(a / BIN), end = Math.min(t, (bi + 1) * BIN);
        const k = bi - this.chunkBin0;
        if (k >= 0 && k < this.chunk.length) this.chunk[k] += (end - a) * level;
        a = end;
      }
    }
    this.lastEdge = t;
  }
  // Run the CPU for 'samples' audio samples; returns Float32Array of pin-3 duty (0..1)
  run(samples) {
    const cpu = this.cpu;
    this.chunkBin0 = Math.floor(cpu.cycles / BIN);
    this.chunk = new Float32Array(samples);
    const stop = (this.chunkBin0 + samples) * BIN;
    const vecs = this.isrVectors, prog = this.program;
    while (cpu.cycles < stop) {
      if (this._isrStart < 0 && vecs.has(cpu.pc)) this._isrStart = cpu.cycles;
      const isReti = prog[cpu.pc] === 0x9518;
      avrInstruction(cpu);
      cpu.tick();
      if (isReti && this._isrStart >= 0) { this.isrCycles += cpu.cycles - this._isrStart; this.isrCount++; this._isrStart = -1; }
    }
    this._edge(stop);
    for (let i = 0; i < samples; i++) this.chunk[i] /= BIN;
    return this.chunk;
  }
}
