# Drawer Organ: four voices from one Arduino pin

Firmware that makes an Arduino Uno, a piezo and four LEDs (parts any junk drawer has) play a MIDI file in four-part harmony. Arduino's `tone()` sounds one note at a time, and Playtune, the common library for songs with chords, needs one timer and one pin per voice, which caps an Uno at 3. Drawer Organ mixes four voices in software and plays them all through pin 3.

**Try it in your browser:** https://hk-junkdrawer26.fly.dev. The real compiled firmware runs on an emulated ATmega328P. Press play, flip to `tone()` to hear the difference, or drop in your own MIDI file and download a ready-to-flash .hex.

**Video (1:51):** https://youtu.be/RZ0qo8-dVbY

**Code:** https://github.com/ToukoUrsin/drawer-organ (MIT). The sketch is also attached below.

**Honest note:** the board on the page and in the video is simulated (avr8js). The firmware is the real .hex for an Uno and has been tested on the emulator, not on a physical board. Every number below was measured by running the compiled .hex files on the emulator.

## The number

On 4 public-domain carols (234 s of music, 933 notes), measured inside the emulated chip:

| | Drawer Organ | Playtune | tone(), top-note priority |
|---|---|---|---|
| Notes sounding at once | 4 | 3 | 1 |
| Pins used for sound | 1 | 3 | 1 |
| Notes started on time | 933 of 933 | 731 (78%) | 450 (48%) |
| Latest note start vs the MIDI file | 2.15 ms | 13.14 ms | 5.67 ms |
| CPU time spent on sound | 22.6% | 1.1% | 0.6% |
| Firmware size, with one carol | 2,544 bytes | 3,898 bytes | 4,066 bytes |

A note counts as started on time when the chip starts it at the right pitch within 25 ms of its time in the MIDI file. This is read from the emulated chip's memory, not recorded with a microphone. Playtune (Len Shustek's library, MIT) runs unchanged apart from two added lines that record each note start; its score gives each note the first free of its 3 voices and drops it when all 3 are busy. Its timing drifts later through a song, shown in the timing row rather than counted as missed notes. The `tone()` sketch is the strongest one-voice version: it tracks every note the song wants and always plays the highest. Drawer Organ trades CPU (22.6%, the rest is free) for the fourth voice on a single pin. Its song format fits about 15 to 33 minutes of music like these carols in the Uno's flash.

The carols are four-part hymns, so the count mostly shows what a fourth voice buys: Playtune's 202 missing notes are the ones its 3 voices had no room for. Music with more than four parts at once loses notes on Drawer Organ too, and the page tells you how many when you load a file.

## What you need

- Arduino Uno (or a Nano / Pro Mini: any ATmega328P at 16 MHz) and its USB cable
- A **passive** piezo disc (the one inside a dead musical greeting card or toy works)
- 5 × 220 Ω resistors: one for the piezo, one per LED
- 4 LEDs (optional, one per voice)
- A small breadboard and about 10 jumper wires

## Step 1: Wire it

- Pin 3 → 220 Ω → piezo → GND
- Pins 4, 5, 6, 7 → 220 Ω → LED (long leg) → GND, voices 1 to 4
- Put the piezo's and LEDs' ground legs on the breadboard's ground rail, and run one wire from the rail to a GND pin on the Uno.

See the schematic below. Pin 3 is the only sound pin; the LEDs show which voices are playing. Why 220 Ω on the piezo: a piezo disc is a capacitor, so every PWM edge charges it through the resistor; 220 Ω keeps that peak near 23 mA, under the pin's 40 mA limit.

## Step 2: Flash the firmware

**Arduino IDE:** download the repo (Code → Download ZIP on GitHub), open `firmware/DrawerOrgan/DrawerOrgan.ino` (keep `song.h` and `note_inc.h` in the same folder), choose Tools → Board → Arduino Uno and your port, and press Upload. It plays "O Come, All Ye Faithful" in a loop.

**Or a .hex from the web page:** avrdude comes with the Arduino IDE (or `sudo apt install avrdude`, `brew install avrdude`). `avrdude -p atmega328p -c arduino -P /dev/ttyACM0 -b 115200 -U flash:w:mysong.hex:i` (Windows: `-P COM3`; a Nano with the old bootloader: `-b 57600`).

## Step 3: What you should hear

The carol in four parts, with the LEDs flickering one per voice. If not:

- Silent, or one fixed beep: the buzzer is an active one (it has its own oscillator). Use a passive piezo disc.
- Thin bass: a piezo disc is quiet below about 500 Hz, and most notes in these carols are lower, so you mostly hear their harmonics. A small speaker through the same 220 Ω resistor has more bass.
- Everything an octave low and half speed: the board runs at 8 MHz (3.3 V Pro Mini). The sketch expects 16 MHz.
- An LED never lights: it is in backwards.

## Step 4: Your own song

Drop a standard .mid file (type 0 or 1) on the web page. Your browser converts it, patches it into the firmware, plays it on the emulated chip, and gives you two downloads: a .hex with your song inside, and `song.h` for the sketch. Up to four notes sound at once; drum parts are left out, and the page tells you how many notes it dropped or moved. The page plays the song once; the Uno loops it. From the command line: `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`.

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

**Song format.** Each event is a variable-length delay in ticks, then "voice v starts note n" or "voice v stops". The converter gives each MIDI note the free voice closest in pitch (so melodic lines stay on one voice) and drops a note only when four are already sounding (none in these carols; in a bigger chord it keeps the top note and the bass, and a new top or bass note over four held ones cuts the oldest inner note short). "O Come, All Ye Faithful" is 1,126 bytes for 80 seconds.

**The web page** keeps a prebuilt .hex with a 28,672-byte song area; it finds that area's address in the compiled ELF symbol table and writes your song's bytes into it, so it needs no compiler. Then it runs the .hex on avr8js in a Web Worker and plays pin 3 through Web Audio.

## How the numbers were measured

`tools/measure.mjs` runs all three compiled .hex files on avr8js for every song. It watches the chip's memory: a Drawer Organ note starts when its voice's volume byte is set to the attack level; a `tone()` or Playtune note starts when the sketch records the note it starts. Each MIDI note is matched to a start on the right voice (Drawer Organ) or the right pitch (the baselines) within 25 ms. CPU use is the cycles spent inside the sound interrupts divided by all cycles. Everything goes into `numbers.json`, which the page and this write-up read from. Reproduce: `npm ci && bash tools/build-firmware.sh && node tools/measure.mjs`.

## Prior art

Playtune (measured above) plays up to 3 voices with one timer and one pin each, and gives up `millis()` for the third. DZL's "the synth" library (2014, github.com/dzlonline/the_synth) already plays 4 voices through one PWM pin, with wavetables and envelopes, at 20 kHz and about 45% of the CPU. Mozzi is a full synthesis library for Arduino that mixes many oscillators in software, with far more sounds than this. Drawer Organ is the small end of the same idea: one sketch of about 150 lines, square waves at 22.6% CPU, a song format that holds 15 to 33 minutes of music, and a page that turns your MIDI file into a ready-to-flash .hex without a compiler.

## Build notes: what went wrong

- **Playtune looked worse than it is.** The first measurement counted only 423 of Playtune's notes with a 6 ms window. Its notes were right but late: its note clock runs about 0.2 ms per second slow, up to 13 ms late by the end of a carol. The window is now 25 ms and the lateness has its own row.
- **Switching firmware mid-song left a gap.** The first version restarted the song at 0:00. The second started from the same point but was silent until the next note, because notes already sounding were not restarted. Now they are, and the old firmware keeps playing until the new one is ready.
- **Long rests overflowed.** A rest of more than 4.5 minutes wrapped the firmware's 16-bit wait. The converter now splits it.
- **The piezo resistor was 100 Ω.** The current into the disc's capacitance on each 62.5 kHz edge peaks near 50 mA with 100 Ω, over the pin's limit, so it is 220 Ω now.

## Limits

- Square waves with one fixed envelope; no velocity or instruments.
- Four voices: in a chord with more notes than free voices, the top note and the bass are kept and inner notes dropped. A melody or bass note that arrives while four notes are held takes over the oldest inner note, which is cut short. Drums are left out.
- Rests longer than about 4.5 minutes are split into shorter waits.
- Notes outside MIDI 24 to 108 move by octaves into that range.
- 22.6% of the CPU goes to sound.
- On a real pin tone() is louder: it switches the pin fully between 0 and 5 V, while one Drawer Organ voice uses 36 to 60 of the 255 PWM steps (four together reach 240). The page turns tone() down so both play at about the same loudness for the comparison.
- Not tried on a physical Uno: if you build it, the wiring is above.

## Credits

avr8js and wokwi-elements (MIT) by Uri Shaked / Wokwi, Playtune by Len Shustek (MIT), @tonejs/midi (MIT), lit (BSD-3-Clause), the Arduino AVR core (LGPL-2.1), Archivo and IBM Plex Mono fonts (OFL). Carols are public domain, from the Mutopia Project.

Built by Touko Ursin with AI agents (Claude).
