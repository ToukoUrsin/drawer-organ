/*
  Playtune baseline: the same song played by Playtune, the classic polyphonic Arduino
  player by Len Shustek (MIT licence, https://github.com/LenShustek/arduino-playtune).
  Playtune gives every voice its own hardware timer and its own output pin, so an Uno
  plays at most 3 notes at once, on 3 pins. Used in the project to compare against
  Drawer Organ's 4 voices on 1 pin.

  Wiring for this comparison: pins 3, 9 and 10 -> 330 ohm each -> joined -> piezo -> GND.
  score.h is made from the MIDI file by tools/make-playtune-score.mjs (Playtune's score
  format; each note goes to the first free voice, as Playtune's own converter does).
  Playtune.cpp is unchanged except two added lines (marked) that record each note it
  starts, so tools/measure.mjs can see it from inside the chip.
  Note: Playtune's third voice uses Timer0, so millis() and delay() stop working;
  use pt.tune_delay() instead.
*/
#include <avr/pgmspace.h>
#include "Playtune.h"
#include "score.h"

Playtune pt;

void setup() {
  pt.tune_initchan(3);    // voice 1: Timer1
  pt.tune_initchan(9);    // voice 2: Timer2
  pt.tune_initchan(10);   // voice 3: Timer0
  pt.tune_playscore(SCORE);
}

void loop() {
  if (!pt.tune_playing) {          // end of song: pause, repeat
    pt.tune_delay(1500);
    pt.tune_playscore(SCORE);
  }
}
