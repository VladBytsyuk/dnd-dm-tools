import { open, readFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { writePack } from "../../src/domain/content-pack";
import type { PackSource } from "../../src/domain/content-pack";
import { measure } from "./benchmark";
import type { Storage } from "./benchmark";
import { makeExamples } from "./corpora";
import type { Corpus, PackInput } from "./corpora";

async function writeFile(path: string, input: PackInput): Promise<void> {
    const handle = await open(path, "w");
    try {
        await writePack(input, {
            async write(bytes) {
                let written = 0;
                while (written < bytes.length) {
                    const { bytesWritten } = await handle.write(bytes, written, bytes.length - written);
                    if (!bytesWritten) throw new Error("Short write");
                    written += bytesWritten;
                }
            },
        });
    } finally {
        await handle.close();
    }
}

function fileStorage(directory: string): Storage {
    const handles: FileHandle[] = [];
    return {
        async write(input): Promise<PackSource> {
            const path = join(directory, `benchmark-${input.manifest.version}.dndpack`);
            await writeFile(path, input);
            const file = await open(path, "r");
            handles.push(file);
            const { size } = await file.stat();
            return {
                size,
                async read(offset, length) {
                    const bytes = new Uint8Array(length);
                    let read = 0;
                    while (read < length) {
                        const { bytesRead } = await file.read(bytes, read, length - read, offset + read);
                        if (!bytesRead) throw new Error("Unexpected end of file");
                        read += bytesRead;
                    }
                    return bytes;
                },
            };
        },
        async close() {
            await Promise.all(handles.splice(0).map(handle => handle.close()));
        },
    };
}

async function main() {
    const [mode, directory, audioPath, profile] = process.argv.slice(2);
    if (mode === "examples") {
        for (const input of makeExamples()) {
            if (audioPath && input.manifest.packId !== audioPath) continue;
            await writeFile(join(directory, `${input.manifest.packId}.dndpack`), input);
        }
        return;
    }

    const singleCycle = mode === "single-book";
    const corpus: Corpus = singleCycle ? "book" : mode as Corpus;
    const audio = corpus === "campaign" ? await readFile(audioPath) : new Uint8Array();
    const storage = fileStorage(directory);
    try {
        const result = await measure(corpus, storage, audio, { singleCycle, extended: profile !== "primary" });
        console.log(JSON.stringify({ ...result, singleCycle, profile: profile ?? "extended", rssMiB: Number((process.resourceUsage().maxRSS / 1024).toFixed(1)) }));
    } finally {
        await storage.close();
    }
}

void main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
