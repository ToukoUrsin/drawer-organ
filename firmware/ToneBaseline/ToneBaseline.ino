/*
  Tone baseline — the same song, played the usual way with Arduino's tone().
  tone() drives one square wave on one pin, so it can only sound one note at a time.
  To make it as strong as a one-voice player can be, it keeps track of every note
  that should be sounding and always plays the highest one ("top-note priority",
  which keeps the melody of most songs).
  Used in the project to compare against Drawer Organ's four voices.
  Same wiring: pin 3 -> 220 ohm -> piezo -> GND.
*/
#include <avr/pgmspace.h>
#include "song.h"

const uint8_t AUDIO_PIN = 3;
const unsigned long TICK_US = 4096;     // same song clock as Drawer Organ (64 / 15625 s)
uint16_t pos = 0;

uint8_t readByte() { return pgm_read_byte(&SONG[pos++]); }
uint16_t readDelta() {
  uint16_t d = 0; uint8_t b; uint8_t shift = 0;
  do { b = readByte(); d |= (uint16_t)(b & 0x7F) << shift; shift += 7; } while (b & 0x80);
  return d;
}
// Frequency in Hz for each MIDI note, kept in flash.
const uint16_t NOTE_HZ[128] PROGMEM = {
#include "note_hz.h"
};
unsigned int noteHz(uint8_t n) { return pgm_read_word(&NOTE_HZ[n & 127]); }

uint8_t held[4];                 // note each of the song's 4 voices wants (0 = none)
volatile uint8_t toneNote = 0;   // note tone() is playing now (0 = silent)

// Play the highest held note. 'attack' = a new note just started on top, so restart it.
void update(bool attack) {
  uint8_t top = 0;
  for (uint8_t v = 0; v < 4; v++) if (held[v] > top) top = held[v];
  if (top == 0) { if (toneNote) { noTone(AUDIO_PIN); toneNote = 0; } return; }
  if (top != toneNote || attack) { tone(AUDIO_PIN, noteHz(top)); toneNote = top; }
}

unsigned long due;
void setup() { pinMode(AUDIO_PIN, OUTPUT); due = micros(); }

void loop() {
  uint16_t d = readDelta();
  due += d * TICK_US;
  while ((long)(micros() - due) < 0) { }      // wait until the event is due
  uint8_t cmd = readByte();
  if (cmd == 0xFF) {                           // end of song: silence, pause, repeat
    for (uint8_t v = 0; v < 4; v++) held[v] = 0;
    update(false); delay(1500); pos = 0; due = micros(); return;
  }
  uint8_t v = cmd & 0x03;
  if (cmd & 0x80) {
    uint8_t n = readByte(); held[v] = n;
    bool onTop = true;
    for (uint8_t i = 0; i < 4; i++) if (i != v && held[i] > n) onTop = false;
    update(onTop);
  } else { held[v] = 0; update(false); }
}
