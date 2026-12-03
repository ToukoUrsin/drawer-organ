#!/usr/bin/env bash
# Builds the three sketches with arduino-cli exactly as the Arduino IDE would (board arduino:avr:uno),
# plus a "template" Drawer Organ whose SONG array is padded to SONG_CAPACITY bytes so the
# web page can drop any song into the .hex without a compiler.
# Output: firmware/hex/{DrawerOrgan,ToneBaseline,PlaytuneBaseline,template,template_tone,template_playtune}.hex + firmware/hex/firmware.json
set -euo pipefail
cd "$(dirname "$0")/.."
SONG_CAPACITY=${SONG_CAPACITY:-28672}
OUT=firmware/hex; mkdir -p "$OUT" .build
if ! command -v arduino-cli >/dev/null; then
  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh >/dev/null 2>&1 \
   || { mkdir -p "$HOME/bin"; curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR="$HOME/bin" sh; export PATH="$HOME/bin:$PATH"; }
fi
arduino-cli version
arduino-cli core update-index >/dev/null
arduino-cli core install arduino:avr >/dev/null
CORE_VER=$(arduino-cli core list | awk '/arduino:avr/{print $2}')
NM=$(find "$HOME/.arduino15/packages/arduino/tools/avr-gcc" -name avr-nm -type f | head -1)
SIZE=$(find "$HOME/.arduino15/packages/arduino/tools/avr-gcc" -name avr-size -type f | head -1)
GCC_VER=$(basename "$(dirname "$(dirname "$NM")")")

# template copy of DrawerOrgan with a padded song
rm -rf .build/template && mkdir -p .build/template && cp firmware/DrawerOrgan/*.ino firmware/DrawerOrgan/*.h .build/template/
mv .build/template/DrawerOrgan.ino .build/template/template.ino
node tools/make-song-h.mjs songs/adeste-fideles.mid --pad "$SONG_CAPACITY" --out .build/template/song.h

# Playtune baseline: its score for the default song, and a padded template too
node tools/make-playtune-score.mjs songs/adeste-fideles.mid --out firmware/PlaytuneBaseline/score.h
rm -rf .build/template_playtune && mkdir -p .build/template_playtune && cp firmware/PlaytuneBaseline/PlaytuneBaseline.ino .build/template_playtune/template_playtune.ino && cp firmware/PlaytuneBaseline/Playtune.cpp firmware/PlaytuneBaseline/Playtune.h .build/template_playtune/
node tools/make-playtune-score.mjs songs/adeste-fideles.mid --pad "$SONG_CAPACITY" --out .build/template_playtune/score.h

# same for the tone() baseline, so it can play any song too
rm -rf .build/template_tone && mkdir -p .build/template_tone && cp firmware/ToneBaseline/ToneBaseline.ino .build/template_tone/template_tone.ino && cp firmware/ToneBaseline/*.h .build/template_tone/
node tools/make-song-h.mjs songs/adeste-fideles.mid --pad "$SONG_CAPACITY" --out .build/template_tone/song.h

for s in firmware/DrawerOrgan firmware/ToneBaseline firmware/PlaytuneBaseline .build/template .build/template_tone .build/template_playtune; do
  n=$(basename "$s")
  arduino-cli compile -b arduino:avr:uno --output-dir ".build/out-$n" "$s" 2>&1 | tail -3
  cp ".build/out-$n/$n.ino.hex" "$OUT/$n.hex"
  cp ".build/out-$n/$n.ino.elf" ".build/$n.elf"
done

node tools/fw-info.mjs "$NM" "$CORE_VER" "$GCC_VER"
