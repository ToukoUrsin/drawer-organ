# PRODUCT.md — Drawer Organ

(Inferred from the entry brief; no interview was possible: the lead runs with no human. Assumptions labelled.)

- What it is: a four-voice music engine for an Arduino Uno and a piezo from the junk drawer. The web page runs the real compiled firmware on an emulated ATmega328P and plays it; any MIDI file can be dropped in and downloaded as a ready-to-flash .hex or an Arduino song.h.
- Audience: Hackster.io judges and makers (hobbyist electronics people, many beginners). They know Arduino, tone(), piezos, breadboards. They read BOMs and schematics.
- Job of the page: in 5 seconds show the toy and let the visitor hear it; in 60 seconds prove "4 voices from one pin" against tone(); let them try their own song; point to the build guide.
- Tone: playful, December, junk-drawer warmth; precise where numbers appear. Not corporate, not neon "maker" cliché, not dark.
- Constraints: light theme, minimal, one thing per screen, works at 390 px, no code/JSON in the main view, every number from numbers.json, sources cited, simulated parts labelled once.
- Assumption: the visitor has speakers on; the page must still read without sound (scope + LEDs).
