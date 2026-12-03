# Drawer Organ

Four voices from one Arduino pin: an Arduino Uno, a piezo and four LEDs play a MIDI file in four-part harmony.

**Live:** https://hk-junkdrawer26.fly.dev (the real firmware runs on an emulated ATmega328P in your browser; press play, or drop in your own MIDI file and download a ready-to-flash .hex)
**Video:** _added at submission_
**Step-by-step guide:** https://www.hackster.io/touko/drawer-organ-four-voices-from-one-arduino-pin-cf7f9f

## The number

On the same 4 public-domain carols (234 s of music, 933 notes), measured inside the emulated chip:

| | **Drawer Organ** | [Playtune](https://github.com/LenShustek/arduino-playtune) | `tone()`, top-note priority |
|---|---|---|---|
| Notes sounding at once | **4** | 3 | 1 |
| Pins used for sound | **1** | 3 | 1 |
| Notes heard | **933 of 933** | 731 (78%) | 450 (48%) |
| Latest note start vs the MIDI file | 2.15 ms | 13.14 ms | 5.67 ms |
| CPU time spent making sound | 22.6% | 1.1% | 0.6% |
| Firmware size, with "O Come, All Ye Faithful" | 2,544 B | 3,898 B | 4,066 B |

A note counts as *heard* when the chip starts it at the right pitch within 25 ms of its time in the MIDI file. Drawer Organ's song format fits about 15 to 33 minutes of music like these carols in the Uno's flash (busiest to sparsest song).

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
- **Song format.** A MIDI file becomes a byte stream: a variable-length delay in ticks, then "voice v starts note n" or "voice v stops". A converter assigns notes to the four voices (the free voice nearest in pitch) and drops a note only when four are already sounding. "O Come, All Ye Faithful" is 1,126 bytes for 80 s.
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

Arduino Uno (or Nano / Pro Mini at 16 MHz), a **passive** piezo (a disc from a dead greeting card works) with a 100 Ω resistor from pin 3, other side to GND; optionally four LEDs with 220 Ω resistors on pins 4–7. Schematic: `web/public/schematic.svg`.

**Arduino IDE:** open `firmware/DrawerOrgan/DrawerOrgan.ino`, Tools → Board → Arduino Uno, pick the port, Upload. It plays "O Come, All Ye Faithful" in a loop.

**A .hex from the page:** `avrdude -p atmega328p -c arduino -P /dev/ttyACM0 -b 115200 -U flash:w:mysong.hex:i` (Windows: `-P COM3`; an old-bootloader Nano: `-b 57600`).

**Your own song:** `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`, then upload the sketch. Or use the web page, which gives you song.h or a ready .hex.

**What you should hear:** the carol in four parts, the LEDs flickering one per voice. If not:
- Silent, or one fixed beep: the buzzer is an *active* one (it has its own oscillator). Use a passive piezo disc.
- Thin bass: a piezo disc is quiet below about 500 Hz. A small speaker through a 220 Ω resistor (keeps the pin under 25 mA) has more bass.
- Everything an octave low and half speed: the board runs at 8 MHz (3.3 V Pro Mini). The sketch expects 16 MHz.
- An LED never lights: it is in backwards (long leg towards the Arduino pin).

## What is real, simulated, synthetic

- **Real:** the firmware (compiled with arduino-cli for `arduino:avr:uno`, core 1.8.8), the MIDI converter, Playtune (unchanged apart from the two measurement lines), the songs (public domain, from the Mutopia Project; sources in `songs/sources.json`).
- **Simulated:** the board. Everything you hear and every number was produced by running the compiled .hex files on the avr8js ATmega328P emulator. The firmware has not been tested on a physical Uno.
- In the emulator, the Drawer Organ's audio is the PWM duty set in `OCR2B` each 256-cycle period (the pin's average voltage), not every PWM edge; `tone()`'s audio is pin 3's actual edges.
- Nothing is synthetic: no generated data or recordings.

## Limits

- Takes standard MIDI files (type 0 or 1). Four voices; a fifth simultaneous note is dropped (none were in these carols). Drum parts (MIDI channel 10) are left out. The page says how many notes it dropped or changed.
- Square waves only, with a fixed organ-like envelope; no velocity or instruments.
- Notes outside MIDI 24–108 (C1–C8) are moved by octaves into that range (higher ones would alias at a 15.6 kHz sample rate).
- Songs up to 28,672 bytes; longer songs keep their start.
- 22.6% of the CPU goes to sound, so there is less room for other work than with Playtune.
- On slow phones the emulator may run slower than real time; the page buffers first, then may pause.

## Prior art

[Playtune](https://github.com/LenShustek/arduino-playtune) (measured above) plays up to 3 voices on an Uno with one timer and pin per voice. [Mozzi](https://sensorium.github.io/Mozzi/) is a full synthesis library for Arduino that mixes many oscillators in software, with far more sounds than Drawer Organ. Drawer Organ is the small end: one sketch of about 150 lines, one pin, four voices, a piezo, and a browser page that turns your MIDI file into a .hex without a compiler.

## Credits

[avr8js](https://github.com/wokwi/avr8js) (MIT) and [wokwi-elements](https://github.com/wokwi/wokwi-elements) (MIT) by Uri Shaked / Wokwi; [Playtune](https://github.com/LenShustek/arduino-playtune) by Len Shustek (MIT); [lit](https://lit.dev) (BSD-3-Clause); [@tonejs/midi](https://github.com/Tonejs/Midi) (MIT); Arduino AVR core (LGPL-2.1); fonts Archivo and IBM Plex Mono (SIL OFL 1.1); carols from [the Mutopia Project](https://www.mutopiaproject.org/) (public domain).

Built by Touko Ursin with AI agents (Claude).

## License

MIT, see LICENSE. `firmware/PlaytuneBaseline/Playtune.*` keeps its own MIT licence (Playtune-LICENSE.txt).
