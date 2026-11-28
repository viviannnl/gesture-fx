#!/bin/sh
# Pre-records the speech words with a macOS voice into public/speech/<word>.wav, so they play
# through Web Audio (reliable in every browser) instead of speechSynthesis.
# Usage: sh scripts/make-speech.sh [voice] — re-run after changing CONFIG.speech.words/pronounce.
set -e
VOICE="${1:-Samantha}"
OUT="$(dirname "$0")/../public/speech"
mkdir -p "$OUT"
for w in eye love you so much; do
  say -v "$VOICE" -o "$OUT/$w.aiff" "$w"
  afconvert -f WAVE -d LEI16@24000 -c 1 "$OUT/$w.aiff" "$OUT/$w.wav"
  rm "$OUT/$w.aiff"
done
ls -la "$OUT"
