import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { audioArgs } from "./tone.mjs";

const scratch = mkdtempSync(join(tmpdir(), "dndpack-benchmark-"));
const runner = join(scratch, "node.cjs");
const audio = join(scratch, "tone.mp3");

function run(command, args) {
    const result = spawnSync(command, args, { stdio: "inherit" });
    if (result.status !== 0) throw result.error ?? new Error(`${command}: ${result.signal ?? result.status}`);
}

try {
    await build({ bundle: true, entryPoints: ["scripts/content-pack/node.ts"], outfile: runner, platform: "node" });
    const mode = process.argv[2];
    if (mode === "examples") {
        run(process.execPath, [runner, mode, "docs/v2/examples", ...process.argv.slice(3)]);
    } else if (mode === "single-book") {
        run(process.execPath, [runner, mode, scratch]);
    } else {
        run("ffmpeg", [...audioArgs, audio]);
        const corpora = mode === "primary" ? ["book", "campaign"] : ["book", "campaign", "small-assets"];
        for (const corpus of corpora) {
            run(process.execPath, [runner, corpus, scratch, audio, mode ?? "extended"]);
        }
    }
} finally {
    rmSync(scratch, { force: true, recursive: true });
}
