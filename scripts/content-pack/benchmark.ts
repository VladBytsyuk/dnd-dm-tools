import { openPack } from "../../src/domain/content-pack";
import type { PackSource } from "../../src/domain/content-pack";
import { makeCorpus } from "./corpora";
import type { Corpus, PackInput } from "./corpora";

export type Storage = {
    write(input: PackInput): Promise<PackSource>;
    close(): Promise<void>;
};

async function trial(storage: Storage, input: PackInput, audioBytes: number, extended: boolean) {
    const start = performance.now();
    const source = await storage.write(input);
    const pack = performance.now() - start;

    const readStart = performance.now();
    let bytesRead = 0;
    const reader = await openPack({
        size: source.size,
        read(offset, length) {
            bytesRead += length;
            return source.read(offset, length);
        },
    });
    const index = performance.now() - readStart;
    const indexBytes = bytesRead;
    const { entities } = await reader.readEntities();
    const read = performance.now() - readStart;
    if (entities.length !== input.entities.length) throw Error("Entity count mismatch");

    let first: number | undefined;
    let audio: number | undefined;
    if (audioBytes) {
        const audioStart = performance.now();
        let size = 0;
        for await (const part of reader.readAsset("asset-0")) {
            if (!size) first = performance.now() - audioStart;
            size += part.length;
        }
        audio = performance.now() - audioStart;
        if (size !== audioBytes) throw Error("Audio bytes mismatch");
    }

    let verify: number | undefined;
    let repack: number | undefined;
    if (extended) {
        const verifyStart = performance.now();
        await reader.verifyAssets();
        verify = index + performance.now() - verifyStart;

        const next = { ...input, manifest: { ...input.manifest, version: 2 } };
        const repackStart = performance.now();
        await storage.write(next);
        repack = performance.now() - repackStart;
    }
    await storage.close();

    return { bytes: source.size, indexBytes, pack, index, read, verify, first, audio, repack };
}

export async function measure(
    corpus: Corpus,
    storage: Storage,
    audio: Uint8Array,
    { singleCycle = false, extended = true } = {},
) {
    const input = makeCorpus(corpus, audio);
    const audioBytes = corpus === "campaign" ? audio.length : 0;
    for (let i = 0; i < (singleCycle ? 0 : 2); i++) await trial(storage, input, audioBytes, extended);
    const runs: Awaited<ReturnType<typeof trial>>[] = [];
    for (let i = 0; i < (singleCycle ? 1 : 15); i++) runs.push(await trial(storage, input, audioBytes, extended));
    const { bytes, indexBytes } = runs[0];
    const timings = Object.fromEntries(
        (["pack", "index", "read", "verify", "first", "audio", "repack"] as const)
            .map(key => {
                const times = runs.flatMap(run => run[key] === undefined ? [] : [run[key]]).sort((a, b) => a - b);
                const value = times[Math.ceil(times.length * 0.95) - 1];
                return [key, value === undefined ? undefined : Number(value.toFixed(3))];
            }),
    );
    return { corpus, bytes, indexBytes, ...timings };
}
