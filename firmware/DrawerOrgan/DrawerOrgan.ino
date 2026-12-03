/*
  Drawer Organ — four-voice music from one Arduino pin and a piezo.
  ---------------------------------------------------------------
  Board : Arduino Uno (ATmega328P, 16 MHz)
  Wiring: pin 3 --[220 ohm]--> piezo (+), piezo (-) --> GND
          pins 4,5,6,7 --[220 ohm]--> LED (one per voice) --> GND

  How it works, in three layers:
   1. Timer2 runs "fast PWM" at 62.5 kHz on pin 3. The duty cycle (OCR2B)
      is our 8-bit "volume" output. Way above hearing, so the piezo and
      your ear average it into a smooth level: a 1-pin, 1-resistor DAC.
   2. Timer1 fires an interrupt 15,625 times a second. Each time, the
      interrupt advances four oscillators (one per voice), adds up the ones
      whose square wave is "high", and writes the sum to OCR2B. Four
      square waves mixed in software = four notes at once from one pin.
   3. loop() reads the song (a compact list of note events stored in
      flash, see song.h) and changes pitch and volume of the four voices.
      Every 64 samples (4.096 ms) is one "tick" of song time.

  Arduino's tone() can play one note at a time on one pin. This sketch
  plays four, and still leaves most of the CPU free (measured in the repo).
  Song data comes from any MIDI file via the converter on the project page.
*/

#include <avr/pgmspace.h>
#include <avr/interrupt.h>
#include "song.h"          // const uint8_t SONG[] PROGMEM  (generated)

// ---------------- pins (fixed by the hardware, see the notes) -----------------
const uint8_t AUDIO_PIN   = 3;   // OC2B. setupAudio() drives OC2B/OCR2B directly, so moving the
                                 // sound to pin 11 (OC2A) means changing those registers too
const uint8_t FIRST_LED   = 4;   // voice LEDs on pins 4..7: envelopeTick() writes PORTD bits 4..7
                                 // directly (mask 0x0F), so other pins need that line changed
const uint8_t PEAK_VOL    = 60;  // loudness right after a note starts (4 x 60 = 240 < 255)
const uint8_t SUSTAIN_VOL = 36;  // loudness a held note settles to (organ-like)
const uint8_t RELEASE_STEP = 6;  // how fast a note fades after it ends, per tick
const uint16_t LOOP_PAUSE_TICKS = 366;  // ~1.5 s of silence before the song repeats

// ---------------- the four voices -----------------
// phase : where each oscillator is in its cycle (0..65535 = one full wave)
// inc   : how much phase moves per sample = frequency * 65536 / 15625
// vol   : current loudness of the voice (0..PEAK_VOL)
volatile uint16_t phase[4];
volatile uint16_t inc[4];
volatile uint8_t  vol[4];
bool gate[4];                       // true while the song holds the note down

volatile uint8_t ticks = 0;         // counts song ticks, written by the interrupt
uint8_t subTick = 0;                // samples since the last tick (0..63)

// Phase increments for MIDI notes 0..127 at 15,625 samples/s, stored in flash.
// inc = round(440 * 2^((note-69)/12) * 65536 / 15625). Notes above ~7.8 kHz alias,
// so the converter keeps songs inside notes 24..108.
const uint16_t NOTE_INC[128] PROGMEM = {
#include "note_inc.h"
};

// ---------------- the sound engine: runs 15,625 times per second -----------------
ISR(TIMER1_COMPA_vect) {
  uint8_t out = 0;
  for (uint8_t v = 0; v < 4; v++) {
    phase[v] += inc[v];                 // advance the oscillator
    if (phase[v] & 0x8000) out += vol[v];  // top half of the cycle = "high": add its volume
  }
  OCR2B = out;                          // new duty cycle on pin 3 = new sample
  if (++subTick >= 64) {                // every 64 samples = one 4.096 ms song tick
    subTick = 0;
    ticks++;
  }
}

void setupAudio() {
  pinMode(AUDIO_PIN, OUTPUT);
  for (uint8_t i = 0; i < 4; i++) pinMode(FIRST_LED + i, OUTPUT);

  // Timer2: fast PWM (mode 3), non-inverting on OC2B (pin 3), no prescaler -> 62.5 kHz
  TCCR2A = _BV(COM2B1) | _BV(WGM21) | _BV(WGM20);
  TCCR2B = _BV(CS20);
  OCR2B = 0;

  // Timer1: CTC mode, prescaler 64, TOP = 15 -> 16 MHz / 64 / 16 = 15,625 interrupts/s
  TCCR1A = 0;
  TCCR1B = _BV(WGM12) | _BV(CS11) | _BV(CS10);
  OCR1A = 15;
  TIMSK1 = _BV(OCIE1A);
}

// Start or stop one voice. Called from loop(), so 16-bit writes are guarded.
void noteOn(uint8_t v, uint8_t note) {
  uint16_t i = pgm_read_word(&NOTE_INC[note & 127]);
  noInterrupts();
  inc[v] = i;
  vol[v] = PEAK_VOL;
  interrupts();
  gate[v] = true;
}
void noteOff(uint8_t v) { gate[v] = false; }

// Once per tick: shape each voice's loudness and light its LED.
void envelopeTick() {
  uint8_t leds = 0;
  for (uint8_t v = 0; v < 4; v++) {
    uint8_t x = vol[v];
    if (gate[v]) {
      if (x > SUSTAIN_VOL) x -= (x - SUSTAIN_VOL + 7) >> 3;  // ease from peak down to sustain
      leds |= _BV(FIRST_LED + v);
    } else {
      x = (x > RELEASE_STEP) ? x - RELEASE_STEP : 0;          // fade out after note-off
    }
    vol[v] = x;                                               // 8-bit write: atomic
  }
  PORTD = (PORTD & 0x0F) | leds;
}

// ---------------- song reader -----------------
// Format (see tools/song.js): repeated  [delta ticks, varint] [command]
//   command 0x80|v, note  -> voice v plays MIDI note
//   command 0x00|v        -> voice v releases
//   command 0xFF          -> end of song
uint16_t pos = 0;
uint8_t lastTick = 0;

uint8_t readByte() { return pgm_read_byte(&SONG[pos++]); }

uint16_t readDelta() {            // 7 bits per byte, high bit = "more bytes follow"
  uint16_t d = 0; uint8_t b; uint8_t shift = 0;
  do { b = readByte(); d |= (uint16_t)(b & 0x7F) << shift; shift += 7; } while (b & 0x80);
  return d;
}

void waitTicks(uint16_t n) {      // wait n song ticks, shaping the sound meanwhile
  while (n--) {
    while (ticks == lastTick) { } // the interrupt bumps 'ticks' every 4.096 ms
    lastTick++;
    envelopeTick();
  }
}

void setup() {
  setupAudio();
}

void loop() {
  waitTicks(readDelta());                      // rest until the next event is due
  uint8_t cmd = readByte();
  if (cmd == 0xFF) {                           // end of song: release all, pause, start over
    for (uint8_t v = 0; v < 4; v++) noteOff(v);
    waitTicks(LOOP_PAUSE_TICKS);
    pos = 0;
    return;
  }
  uint8_t v = cmd & 0x03;                      // which of the four voices
  if (cmd & 0x80) noteOn(v, readByte());
  else            noteOff(v);
}
