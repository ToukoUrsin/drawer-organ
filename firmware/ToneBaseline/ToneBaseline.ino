/*
  Tone baseline — the same song, played the usual way with Arduino's tone().
  tone() drives one square wave on one pin, so it can only play one voice:
  here voice 0 (the top line). Used in the project to compare against
  Drawer Organ's four voices. Same wiring: pin 3 -> 100 ohm -> piezo -> GND.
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

unsigned long due;
void setup() { pinMode(AUDIO_PIN, OUTPUT); due = micros(); }

void loop() {
  uint16_t d = readDelta();
  due += d * TICK_US;
  while ((long)(micros() - due) < 0) { }      // wait until the event is due
  uint8_t cmd = readByte();
  if (cmd == 0xFF) { noTone(AUDIO_PIN); delay(1500); pos = 0; due = micros(); return; }  // end: pause, repeat
  uint8_t v = cmd & 0x03;
  if (cmd & 0x80) { uint8_t n = readByte(); if (v == 0) tone(AUDIO_PIN, noteHz(n)); }
  else if (v == 0) noTone(AUDIO_PIN);
}
