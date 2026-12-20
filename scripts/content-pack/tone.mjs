export const audioArgs = [
    "-nostdin", "-loglevel", "error",
    "-f", "lavfi", "-i", "anoisesrc=d=120:c=pink:r=44100:a=0.15:s=8301",
    "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "192k", "-y",
];
