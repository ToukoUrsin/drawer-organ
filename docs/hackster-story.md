# Drawer Organ: four voices from one Arduino pin

An Arduino Uno, a piezo and four LEDs from the junk drawer play any MIDI file in four-part harmony. Arduino's `tone()` sounds one note at a time; Drawer Organ mixes four voices in software and plays them through a single pin.

**Try it in your browser:** https://hk-junkdrawer26.fly.dev. The real compiled firmware runs on an emulated ATmega328P. Press play, flip to `tone()` to hear the difference, or drop in your own MIDI file and download a ready-to-flash .hex.

**Honest note:** the board on the page and in the video is simulated (avr8js). The firmware is the real .hex for an Uno and has been tested on the emulator, not yet on a physical board. Every number below was measured by running the compiled .hex files on the emulator.

## The number

On 4 public-domain carols (234 s of music), measured inside the emulated chip:

| | Drawer Organ | tone(), top-note priority |
|---|---|---|
| Notes sounding at once | 4 | 1 |
| Notes heard | 933 of 933 | 450 of 933 |
| Latest note start vs the MIDI file | 2.15 ms | 5.67 ms |
| CPU time spent on sound | 22.6% | under 1% |
| Firmware size | 2544 bytes | 4066 bytes |

A note counts as heard when the chip starts it at the right pitch within 6 ms of the time in the MIDI file. The `tone()` sketch is the strongest simple version: it tracks every note the song wants and always plays the highest one. It still loses about half the notes. About 18 minutes of music fit in the Uno's flash.

## What you need

- Arduino Uno (or a Nano / Pro Mini: any ATmega328P at 16 MHz)
- A passive piezo disc (the one inside a dead musical greeting card or toy works)
- 100 Ω resistor for the piezo
- 4 LEDs and 4 × 220 Ω resistors (optional, one per voice)
- Jumper wires, a USB cable and (optional) a small breadboard for the shared GND

## Step 1: Wire it

- Pin 3 → 100 Ω → piezo → GND
- Pins 4, 5, 6, 7 → 220 Ω → LED → GND (voice 1 to 4)

See the schematic in the attachments. Pin 3 is the only sound pin; the LEDs just show which voices are playing.

## Step 2: Flash the firmware

Either open `firmware/DrawerOrgan/DrawerOrgan.ino` from the GitHub repo in the Arduino IDE and upload it (it comes with "O Come, All Ye Faithful" in `song.h`), or download a ready .hex from the web page and flash it with avrdude or any .hex uploader.

## Step 3: Your own song

Drop any .mid file on the web page. Your browser converts it, patches it into the firmware, plays it on the emulated chip, and gives you two downloads: a .hex with your song inside, and `song.h` for the sketch. From the command line: `node tools/make-song-h.mjs mysong.mid --out firmware/DrawerOrgan/song.h`.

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

`tools/measure.mjs` runs both compiled .hex files on avr8js for every song. It watches the chip's memory: a Drawer Organ note starts when its voice's volume byte is set to the attack level; a `tone()` note starts when the sketch records the note it is playing. Each MIDI note is matched to a start on the right voice (Drawer Organ) or the right pitch (`tone()`) within 6 ms. CPU use is the cycles spent inside the sound interrupt divided by all cycles. Everything goes into `numbers.json`, which the page and this write-up read from. Reproduce: `npm ci && bash tools/build-firmware.sh && node tools/measure.mjs`.

## Limits

- Square waves with one fixed envelope; no velocity or instruments.
- Four voices; a fifth simultaneous note is dropped.
- Notes outside MIDI 24 to 108 move by octaves into that range.
- Not yet tried on a physical Uno: if you build it, the wiring is above.

## Credits

avr8js and wokwi-elements (MIT) by Uri Shaked / Wokwi, @tonejs/midi (MIT), lit (BSD-3-Clause), the Arduino AVR core (LGPL-2.1), Archivo and IBM Plex Mono fonts (OFL). Carols are public domain, from the Mutopia Project.

Built by Touko Ursin with AI agents (Claude).
