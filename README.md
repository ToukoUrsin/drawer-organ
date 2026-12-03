# Drawer Organ

Four voices from one Arduino pin: an Arduino Uno, a piezo and four LEDs play a MIDI file in four-part harmony.

**Live:** https://hk-junkdrawer26.fly.dev (the real firmware runs on an emulated ATmega328P in your browser; press play, or drop in your own MIDI file and download a ready-to-flash .hex)
**Video:** https://youtu.be/RZ0qo8-dVbY (1:51)
**Step-by-step guide:** https://www.hackster.io/touko/drawer-organ-four-voices-from-one-arduino-pin-cf7f9f

## The number

On the same 4 public-domain carols (234 s of music, 933 notes), measured inside the emulated chip:

| | **Drawer Organ** | [Playtune](https://github.com/LenShustek/arduino-playtune) | `tone()`, top-note priority |
|---|---|---|---|
| Notes sounding at once | **4** | 3 | 1 |
| Pins used for sound | **1** | 3 | 1 |
| Notes started on time | **933 of 933** | 731 (78%) | 450 (48%) |
| Latest note start vs the MIDI file | 2.15 ms | 13.14 ms | 5.67 ms |
| CPU time spent making sound | 22.6% | 1.1% | 0.6% |
| Firmware size, with "O Come, All Ye Faithful" | 2,544 B | 3,898 B | 4,066 B |

A note counts as *started on time* when the chip starts it at the right pitch within 25 ms of its time in the MIDI file. This is read from the emulated chip's memory (the moment the firmware starts the note), not recorded with a microphone. Drawer Organ's song format fits about 15 to 33 minutes of music like these carols in the Uno's flash (busiest to sparsest song).

The carols are four-part hymns, so the count mostly shows what a fourth voice buys: Playtune's 202 missing notes are the ones its 3 voices had no room for. Music with more than four parts at once loses notes on Drawer Organ too, and the page tells you how many when you load a file.

The two baselines:
- **Playtune** (Len Shustek, MIT) is the best-known way to get chords out of an Uno: each voice gets its own hardware timer and its own pin, so an Uno has 3 voices on 3 pins (and loses `millis()`, because the third voice takes Timer0). It uses almost no CPU. It is vendored unchanged in `firmware/PlaytuneBaseline/` except two added lines that record each note start for the measurement. The score gives each note the first free voice, like Playtune's own converter; a note is dropped when all 3 are busy. Its timing drifts later through a song (its note clock runs slightly slow), which is why the window is 25 ms rather than tighter: drift is shown in the timing row, not counted as missing notes.
- **`tone()`** is the strongest simple sketch: it keeps track of every note the song wants and always plays the highest one. It still drops about half the notes, because `tone()` makes one square wave at a time.

Drawer Organ trades CPU (22.6%, the rest is free) for a fourth voice on a single pin.

### Reproduce it

```sh
npm ci
npm test                         # converter checks
bash tools/build-firmware.sh     # arduino-cli, board arduino:avr:uno -> firmware/hex/*.hex + firmware.json
node tools/measure.mjs           # runs all three .hex files on avr8js for every song -> numbers.json
```

`numbers.json` holds every number the page and this README show, the commit it was measured on (dc80398) and the emulator version (avr8js 0.21.1).

## How it works

- **One pin, four voices.** Timer2 runs a 62.5 kHz fast PWM on pin 3 (OC2B): the piezo can't follow 62.5 kHz, so the PWM duty acts as an 8-bit DAC.
- **The mixer.** Timer1 fires an interrupt 15,625 times a second. Each time, four 16-bit phase accumulators step forward (one per voice); a voice whose square wave is high adds its volume. The sum goes to `OCR2B`. That's 22.6% of the CPU.
- **Envelope and LEDs.** Every 64 samples (4.1 ms, the song's tick) each voice's volume decays from attack to sustain, like an organ pipe settling. Pins 4–7 light one LED per sounding voice.
- **Song format.** A MIDI file becomes a byte stream: a variable-length delay in ticks, then "voice v starts note n" or "voice v stops". A converter assigns notes to the four voices (the free voice nearest in pitch) and drops a note only when four are already sounding (in a bigger chord it keeps the top note and the bass, and a new top or bass note over four held ones cuts the oldest inner note short). "O Come, All Ye Faithful" is 1,126 bytes for 80 s.
- **The web page** patches the song bytes into a prebuilt .hex (the `SONG` array's address comes from the ELF symbol table), so it needs no compiler. It runs the .hex on [avr8js](https://github.com/wokwi/avr8js) in a Web Worker, and plays pin 3's signal through Web Audio.

```
firmware/DrawerOrgan/       the 4-voice sketch (open in the Arduino IDE; song.h holds the song)
firmware/ToneBaseline/      the same song with tone(), for comparison
firmware/PlaytuneBaseline/  the same song with Playtune (3 timers, 3 pins), for comparison
firmware/hex/               compiled .hex files + firmware.json (symbol addresses)
tools/                      MIDI -> song.h / Playtune score, firmware build, measurement, tests
web/                        the page (emulator, player, converter)
songs/                      the public-domain MIDI files and where they came from
```

## Build it

Parts: an Arduino Uno (or Nano / Pro Mini at 16 MHz) and its USB cable, a **passive** piezo disc (the one in a dead musical greeting card works), five 220 Ω resistors, four LEDs (optional), a small breadboard and about 10 jumper wires.

- Pin 3 → 220 Ω → piezo → GND. A piezo disc is a capacitor, so every PWM edge charges it through the resistor; 220 Ω keeps that peak near 23 mA, under the pin's 40 mA limit.
- Pins 4, 5, 6, 7 → 220 Ω → LED (long leg) → GND, voices 1 to 4.
- All grounds to the breadboard's ground rail, then one wire to an Uno GND pin. Schematic: `web/public/schematic.svg`.

**Arduino IDE:** open `firmware/DrawerOrgan/DrawerOrgan.ino`, Tools → Board → Arduino Uno, pick the port, Upload. It plays "O Come, All Ye Faithful" in a loop.

**A .hex from the page:** avrdude comes with the Arduino IDE (or `sudo apt install avrdude`, `brew install avrdude`). `avrdude -p atmega328p -c arduino -P /dev/ttyACM0 -b 115200 -U flash:w:mysong.hex:i` (Windows: `-P COM3`; an old-bootloader Nano: `-b 57600`).

**Your own song:** `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`, then upload the sketch. Or use the web page, which gives you song.h or a ready .hex.

**What you should hear:** the carol in four parts, the LEDs flickering one per voice. If not:
- Silent, or one fixed beep: the buzzer is an active one (it has its own oscillator). Use a passive piezo disc.
- Thin bass: a piezo disc is quiet below about 500 Hz, and most notes in these carols are lower, so you mostly hear their harmonics. A small speaker through the same 220 Ω resistor has more bass.
- Everything an octave low and half speed: the board runs at 8 MHz (3.3 V Pro Mini). The sketch expects 16 MHz.
- An LED never lights: it is in backwards (long leg towards the Arduino pin).

## What is real, simulated, synthetic

- **Real:** the firmware (compiled with arduino-cli for `arduino:avr:uno`, core 1.8.8), the MIDI converter, Playtune (unchanged apart from the two measurement lines), the songs (public domain, from the Mutopia Project; sources in `songs/sources.json`).
- **Simulated:** the board. Everything you hear and every number was produced by running the compiled .hex files on the avr8js ATmega328P emulator. The firmware has not been tested on a physical Uno.
- In the emulator, the Drawer Organ's audio is the PWM duty set in `OCR2B` each 256-cycle period (the pin's average voltage), not every PWM edge; `tone()`'s audio is pin 3's actual edges.
- Nothing is synthetic: no generated data or recordings.

## Limits

- Takes standard MIDI files (type 0 or 1; type 2 is refused). Four voices: when a chord has more notes than there are free voices, the top note and the bass are kept and inner notes are dropped (none were dropped in these carols). A melody or bass note that arrives while four notes are held takes over the oldest inner note, which is cut short. Drum parts (MIDI channel 10) are left out. The page says how many notes it dropped or changed.
- Square waves only, with a fixed organ-like envelope; no velocity or instruments.
- Notes outside MIDI 24–108 (C1–C8) are moved by octaves into that range (higher ones would alias at a 15.6 kHz sample rate).
- Songs up to 28,672 bytes; longer songs keep their start.
- 22.6% of the CPU goes to sound, so there is less room for other work than with Playtune.
- On a real pin `tone()` is louder: it switches the pin fully between 0 and 5 V, while one Drawer Organ voice uses 36 to 60 of the 255 PWM steps (four together reach 240). The page turns `tone()` down so both play at about the same loudness for the comparison.
- On slow phones the emulator may run slower than real time; the page buffers first, then may pause.
- The page plays a song once; the firmware on a real Uno starts it again after a short pause.
- Rests longer than about 4.5 minutes are split into shorter waits (the firmware counts a wait in 16 bits).

## Prior art

[Playtune](https://github.com/LenShustek/arduino-playtune) (measured above) plays up to 3 voices on an Uno with one timer and pin per voice. DZL's [the synth](https://github.com/dzlonline/the_synth) (2014) already plays 4 voices through one PWM pin, with wavetables and envelopes, at a 20 kHz sample rate and about 45% of the CPU (its README). [Mozzi](https://sensorium.github.io/Mozzi/) is a full synthesis library for Arduino that mixes many oscillators in software, with far more sounds than Drawer Organ. Drawer Organ is the small end of the same idea: one sketch of about 150 lines, square waves at 22.6% CPU, a compact song format that holds 15 to 33 minutes of music, and a browser page that turns your MIDI file into a ready-to-flash .hex without a compiler.

## Build notes: what went wrong

- **Playtune looked worse than it is.** The first measurement counted only 423 of Playtune's notes with a 6 ms window. Its notes were right but late: its note clock runs about 0.2 ms per second slow, up to 13 ms late by the end of a carol. The window is now 25 ms and the lateness is shown in its own row.
- **Switching firmware mid-song left a gap.** The first version restarted the song at 0:00. The second started from the same point but was silent until the next note, because notes already sounding were not restarted. Now the new firmware restarts them, and the old one keeps playing until the new one is ready.
- **Long rests overflowed.** A rest of more than 4.5 minutes wrapped the firmware's 16-bit wait and came out short. The converter now splits it (tested in `tools/song.test.mjs`).
- **The piezo resistor was 100 Ω.** Working out the current into the disc's capacitance on each 62.5 kHz edge gave peaks near 50 mA, over the pin's limit, so it is 220 Ω now.

## Credits

[avr8js](https://github.com/wokwi/avr8js) (MIT) and [wokwi-elements](https://github.com/wokwi/wokwi-elements) (MIT) by Uri Shaked / Wokwi; [Playtune](https://github.com/LenShustek/arduino-playtune) by Len Shustek (MIT); [lit](https://lit.dev) (BSD-3-Clause); [@tonejs/midi](https://github.com/Tonejs/Midi) (MIT); Arduino AVR core (LGPL-2.1); fonts Archivo and IBM Plex Mono (SIL OFL 1.1); carols from [the Mutopia Project](https://www.mutopiaproject.org/) (public domain).

Built by Touko Ursin with AI agents (Claude).

## License

MIT, see LICENSE. `firmware/PlaytuneBaseline/Playtune.*` keeps its own MIT licence (Playtune-LICENSE.txt).
