#!/usr/bin/env bash
set -euo pipefail
source_dir="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
cp -- "$source_dir"/{package.json,package-lock.json,trial.cjs} "$scratch"
cd "$scratch"
npm ci --ignore-scripts --no-audit --no-fund >&2
ffmpeg -nostdin -loglevel error -f lavfi -i 'anoisesrc=d=120:c=pink:r=44100:a=0.15:s=8301' -map_metadata -1 -c:a libmp3lame -b:a 192k -y tone.mp3
for corpus in book campaign; do
  for serialization in json cbor msgpack; do
    for compression in zstd br deflate; do
      node trial.cjs "$corpus" "$serialization" "$compression"
    done
  done
done
