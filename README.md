# Drawer Organ

Four voices from one Arduino pin: an Arduino Uno, a piezo and four LEDs play any MIDI file in four-part harmony.

**Live:** https://hk-junkdrawer26.fly.dev (the real firmware runs on an emulated ATmega328P in your browser; press play, or drop in your own MIDI file and download a ready-to-flash .hex)
**Video:** _added at submission_

## The number

On the same 4 public-domain carols (234 s of music), measured inside the emulated chip:

| | Drawer Organ | `tone()` (top-note priority) |
|---|---|---|
| Notes sounding at once | 4 | 1 |
| Notes heard | **933 of 933** | 450 of 933 |
| Latest note start vs the MIDI file | 2.15 ms | 5.67 ms |
| CPU time spent making sound | 22.6% | 0.6% |
| Firmware size | 2544 B | 4066 B |

About 18 minutes of music fit in the Uno's flash. A note counts as *heard* when the chip starts it at the right pitch within 6 ms of the time in the MIDI file.

The baseline is the strongest simple thing you can do with `tone()`: the sketch keeps track of every note the song wants and always plays the highest one. It still drops about half the notes, because `tone()` can only make one square wave at a time.

### Reproduce it

```sh
npm ci
bash tools/build-firmware.sh     # arduino-cli, board arduino:avr:uno -> firmware/hex/*.hex + firmware.json
node tools/measure.mjs           # runs both .hex files on avr8js for every song -> numbers.json
```

`numbers.json` holds every number the page and this README show, the commit it was measured on (3a24480) and the emulator version (avr8js 0.21.1).

## How it works

- **One pin, four voices.** Timer2 runs a 62.5 kHz fast PWM on pin 3 (OC2B): the piezo can't follow 62.5 kHz, so the PWM duty acts as an 8-bit DAC.
- **The mixer.** Timer1 fires an interrupt 15,625 times a second. Each time, four 16-bit phase accumulators step forward (one per voice); a voice whose square wave is high adds its volume. The sum goes to `OCR2B`. That's 22.6% of the CPU; the rest is free.
- **Envelope and LEDs.** Every 64 samples (4.1 ms, the song's tick) each voice's volume decays from attack to sustain, like an organ pipe settling. Pins 4–7 light one LED per sounding voice.
- **Song format.** A MIDI file becomes a byte stream: a variable-length delay in ticks, then "voice v starts note n" or "voice v stops". A converter assigns notes to the four voices (the free voice nearest in pitch) and drops a note only when four are already sounding. Adeste Fideles is 1,126 bytes for 80 s.
- **The web page** patches the song bytes into a prebuilt .hex (the `SONG` array's address comes from the ELF symbol table), so it needs no compiler. It runs the .hex on [avr8js](https://github.com/wokwi/avr8js) in a Web Worker, and plays pin 3's signal through Web Audio.

```
firmware/DrawerOrgan/     the 4-voice sketch (open in the Arduino IDE; song.h holds the song)
firmware/ToneBaseline/    the same song with tone(), for comparison
firmware/hex/             compiled .hex files + firmware.json (symbol addresses)
tools/                    MIDI -> song.h, firmware build, measurement, schematic
web/                      the page (emulator, player, converter)
songs/                    the public-domain MIDI files and where they came from
```

## Build it

Arduino Uno (or Nano/Pro Mini), a passive piezo (a disc from a dead greeting card works) with a 100 Ω resistor from pin 3 to ground, and optionally four LEDs with 220 Ω resistors on pins 4–7. Schematic: `web/public/schematic.svg`.

Make your own song: `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`, then upload the sketch. Or use the web page, which gives you song.h or a ready .hex.

## What is real, simulated, synthetic

- **Real:** the firmware (compiled with arduino-cli for `arduino:avr:uno`, core 1.8.8), the MIDI converter, the songs (public domain, from the Mutopia Project; sources in `songs/sources.json`).
- **Simulated:** the board. Everything you hear and every number was produced by running the compiled .hex on the avr8js ATmega328P emulator. The firmware has not yet been tested on a physical Uno.
- In the emulator, the Drawer Organ's audio is the PWM duty set in `OCR2B` each 256-cycle period (what the pin's average voltage is), not every PWM edge; `tone()`'s audio is pin 3's actual edges.
- Nothing is synthetic: no generated data or recordings.

## Limits

- Four voices; a fifth simultaneous note is dropped (none were in these carols).
- Square waves only, with a fixed organ-like envelope; no velocity.
- Notes outside MIDI 24–108 are moved by octaves into that range (higher ones would alias at a 15.6 kHz sample rate).
- Songs up to 28,672 bytes (about 18 minutes of typical hymn-style music).
- On slow phones the emulator may run slower than real time; the page waits to buffer, then may pause.

## Credits

[avr8js](https://github.com/wokwi/avr8js) (MIT) and [wokwi-elements](https://github.com/wokwi/wokwi-elements) (MIT) by Uri Shaked / Wokwi; [lit](https://lit.dev) (BSD-3-Clause); [@tonejs/midi](https://github.com/Tonejs/Midi) (MIT); Arduino AVR core (LGPL-2.1); fonts Archivo and IBM Plex Mono (SIL OFL 1.1); carols from [the Mutopia Project](https://www.mutopiaproject.org/) (public domain).

Built by Touko Ursin with AI agents (Claude).

## License

MIT, see LICENSE.
