# Drawer Organ: four voices from one Arduino pin

An Arduino Uno, a piezo and four LEDs from the junk drawer play a MIDI file in four-part harmony. Arduino's `tone()` sounds one note at a time, and the usual way to get chords (Playtune) needs one timer and one pin per voice, which caps an Uno at 3. Drawer Organ mixes four voices in software and plays them all through pin 3.

**Try it in your browser:** https://hk-junkdrawer26.fly.dev. The real compiled firmware runs on an emulated ATmega328P. Press play, flip to `tone()` to hear the difference, or drop in your own MIDI file and download a ready-to-flash .hex.

**Code:** https://github.com/ToukoUrsin/drawer-organ (MIT). The sketch is also attached below.

**Honest note:** the board on the page and in the video is simulated (avr8js). The firmware is the real .hex for an Uno and has been tested on the emulator, not on a physical board. Every number below was measured by running the compiled .hex files on the emulator.

## The number

On 4 public-domain carols (234 s of music, 933 notes), measured inside the emulated chip:

| | Drawer Organ | Playtune | tone(), top-note priority |
|---|---|---|---|
| Notes sounding at once | 4 | 3 | 1 |
| Pins used for sound | 1 | 3 | 1 |
| Notes heard | 933 of 933 | 731 (78%) | 450 (48%) |
| Latest note start vs the MIDI file | 2.15 ms | 13.14 ms | 5.67 ms |
| CPU time spent on sound | 22.6% | 1.1% | 0.6% |
| Firmware size, with one carol | 2,544 bytes | 3,898 bytes | 4,066 bytes |

A note counts as heard when the chip starts it at the right pitch within 25 ms of its time in the MIDI file. Playtune (Len Shustek's library, MIT) runs unchanged apart from two added lines that record each note start; its score gives each note the first free of its 3 voices and drops it when all 3 are busy. Its timing drifts later through a song, shown in the timing row rather than counted as missed notes. The `tone()` sketch is the strongest one-voice version: it tracks every note the song wants and always plays the highest. Drawer Organ trades CPU (22.6%, the rest is free) for the fourth voice on a single pin. Its song format fits about 15 to 33 minutes of music like these carols in the Uno's flash.

## What you need

- Arduino Uno (or a Nano / Pro Mini: any ATmega328P at 16 MHz)
- A **passive** piezo disc (the one inside a dead musical greeting card or toy works)
- 100 Ω resistor for the piezo
- 4 LEDs and 4 × 220 Ω resistors (optional, one per voice)
- Jumper wires, a USB cable and (optional) a small breadboard for the shared GND

## Step 1: Wire it

- Pin 3 → 100 Ω → piezo → GND
- Pins 4, 5, 6, 7 → 220 Ω → LED (long leg) → GND, voices 1 to 4

See the schematic below. Pin 3 is the only sound pin; the LEDs show which voices are playing.

## Step 2: Flash the firmware

**Arduino IDE:** download the repo (Code → Download ZIP on GitHub), open `firmware/DrawerOrgan/DrawerOrgan.ino` (keep `song.h` and `note_inc.h` in the same folder), choose Tools → Board → Arduino Uno and your port, and press Upload. It plays "O Come, All Ye Faithful" in a loop.

**Or a .hex from the web page:** `avrdude -p atmega328p -c arduino -P /dev/ttyACM0 -b 115200 -U flash:w:mysong.hex:i` (Windows: `-P COM3`; a Nano with the old bootloader: `-b 57600`).

## Step 3: What you should hear

The carol in four parts, with the LEDs flickering one per voice. If not:

- Silent, or one fixed beep: the buzzer is an *active* one (it has its own oscillator). Use a passive piezo disc.
- Thin bass: a piezo disc is quiet below about 500 Hz. A small speaker through a 220 Ω resistor (keeps the pin under 25 mA) has more bass.
- Everything an octave low and half speed: the board runs at 8 MHz (3.3 V Pro Mini). The sketch expects 16 MHz.
- An LED never lights: it is in backwards.

## Step 4: Your own song

Drop a standard .mid file (type 0 or 1) on the web page. Your browser converts it, patches it into the firmware, plays it on the emulated chip, and gives you two downloads: a .hex with your song inside, and `song.h` for the sketch. Up to four notes sound at once; drum parts are left out, and the page tells you how many notes it dropped or moved. From the command line: `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`.

## How it works

**One pin as a DAC.** Timer2 runs fast PWM at 62.5 kHz on pin 3 (OC2B). The piezo and your ear can't follow 62.5 kHz, so the duty cycle acts like an 8-bit analog output.

**The mixer.** Timer1 fires an interrupt 15,625 times a second. Each voice is a 16-bit phase accumulator; its note sets how far it steps each sample. When a voice is in the top half of its cycle, its volume is added to the output:

```cpp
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
```

This takes 22.6% of the CPU, measured; the rest is free for reading the song.

**Envelope and LEDs.** Every 64 samples (4.1 ms, one song tick) each voice's volume falls from its attack level towards a sustain level, so notes start bright and settle like an organ pipe. The main loop reads the next song event when it is due and lights the LED of each sounding voice.

**Song format.** Each event is a variable-length delay in ticks, then "voice v starts note n" or "voice v stops". The converter gives each MIDI note the free voice closest in pitch (so melodic lines stay on one voice) and drops a note only when four are already sounding (none in these carols). "O Come, All Ye Faithful" is 1,126 bytes for 80 seconds.

**The web page** keeps a prebuilt .hex with a 28,672-byte song area; it finds that area's address in the compiled ELF symbol table and writes your song's bytes into it, so it needs no compiler. Then it runs the .hex on avr8js in a Web Worker and plays pin 3 through Web Audio.

## How the numbers were measured

`tools/measure.mjs` runs all three compiled .hex files on avr8js for every song. It watches the chip's memory: a Drawer Organ note starts when its voice's volume byte is set to the attack level; a `tone()` or Playtune note starts when the sketch records the note it starts. Each MIDI note is matched to a start on the right voice (Drawer Organ) or the right pitch (the baselines) within 25 ms. CPU use is the cycles spent inside the sound interrupts divided by all cycles. Everything goes into `numbers.json`, which the page and this write-up read from. Reproduce: `npm ci && bash tools/build-firmware.sh && node tools/measure.mjs`.

## Prior art

Playtune (measured above) plays up to 3 voices with one timer and one pin each, and gives up `millis()` for the third. Mozzi is a full synthesis library for Arduino that mixes many oscillators in software, with far more sounds than this. Drawer Organ is the small end: one sketch of about 150 lines, one pin, four voices, a piezo, and a page that turns your MIDI file into a .hex without a compiler.

## Limits

- Square waves with one fixed envelope; no velocity or instruments.
- Four voices; a fifth simultaneous note is dropped. Drums are left out.
- Notes outside MIDI 24 to 108 move by octaves into that range.
- 22.6% of the CPU goes to sound.
- Not tried on a physical Uno: if you build it, the wiring is above.

## Credits

avr8js and wokwi-elements (MIT) by Uri Shaked / Wokwi, Playtune by Len Shustek (MIT), @tonejs/midi (MIT), lit (BSD-3-Clause), the Arduino AVR core (LGPL-2.1), Archivo and IBM Plex Mono fonts (OFL). Carols are public domain, from the Mutopia Project.

Built by Touko Ursin with AI agents (Claude).
