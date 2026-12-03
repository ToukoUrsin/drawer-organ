Drawer Organ: four voices from one Arduino pin.

An Arduino Uno, a piezo and four LEDs from the junk drawer play a MIDI file in four-part harmony. Arduino's tone() sounds one note at a time, and Playtune, the usual way to get chords, needs one timer and one pin per voice (3 on an Uno). Drawer Organ mixes four voices in software and plays them through a single pin.

Measured inside the chip on 4 public-domain carols (234 s, 933 notes): Drawer Organ starts all 933 at the right pitch, within 2.15 ms of the MIDI file. Playtune on 3 pins starts 731 (78%); the best one-voice tone() sketch starts 450 (48%). Sound takes 22.6% of the CPU, and 15 to 33 minutes of music fit in flash.

Try it live: https://hk-junkdrawer26.fly.dev. The real compiled firmware runs on an emulated ATmega328P (avr8js) in your browser. Press play, flip to tone() to hear the difference, or drop in your own MIDI file and download a ready-to-flash .hex or song.h.

How it works: Timer2 runs a 62.5 kHz fast PWM on pin 3 as an 8-bit DAC. A Timer1 interrupt fires 15,625 times a second, steps four 16-bit phase accumulators and adds up their square waves. Every 4.1 ms an organ-like envelope runs and the LEDs on pins 4-7 show which voices sound.

Limits: the board in the demo and video is simulated. The firmware has been tested on the emulator, not yet on a physical Uno. Square waves only, four voices at most, drums left out.

Code (MIT), schematic and how to reproduce every number: https://github.com/ToukoUrsin/drawer-organ

Built by Touko Ursin with AI agents (Claude).
