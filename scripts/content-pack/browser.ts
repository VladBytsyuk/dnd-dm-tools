import { writePack } from "../../src/domain/content-pack";
import { measure } from "./benchmark";
import type { Storage } from "./benchmark";
import type { Corpus } from "./corpora";

declare global {
    interface Window {
        runPackBenchmark(corpus: Corpus, base64: string): ReturnType<typeof measure>;
    }
}

const storage: Storage = {
    async write(input) {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let block = new Uint8Array(64 * 1024);
        let used = 0;
        await writePack(input, {
            async write(bytes) {
                let offset = 0;
                while (offset < bytes.length) {
                    const take = Math.min(bytes.length - offset, block.length - used);
                    block.set(bytes.subarray(offset, offset + take), used);
                    used += take;
                    offset += take;
                    if (used === block.length) {
                        parts.push(block);
                        block = new Uint8Array(block.length);
                        used = 0;
                    }
                }
            },
        });
        const file = new Blob([...parts, block.subarray(0, used)]);
        return {
            size: file.size,
            async read(offset, length) {
                return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
            },
        };
    },
    async close() {},
};

window.runPackBenchmark = (corpus, base64) =>
    measure(corpus, storage, Uint8Array.from(atob(base64), char => char.charCodeAt(0)));
