import * as sodiumModule from "libsodium-wrappers";
import type { StateAddress } from "libsodium-wrappers";
import {
    blockBytes, buildHeader, cipherBlockBytes, headerBytes, readExact, streamHeaderBytes, view,
} from "./format";
import type { PackSink, PackSource } from "./format";

type Sodium = typeof sodiumModule & {
    libsodium: {
        HEAPU8: Uint8Array;
        _crypto_secretstream_xchacha20poly1305_statebytes(): number;
        _free(address: number): void;
    };
};

// The ESM wrapper initializes its default export after ready; the CommonJS wrapper exports that object directly.
const module = sodiumModule as typeof sodiumModule & { default?: Sodium };
const sodium = (module.default ?? module) as Sodium;

// This versioned key lets both consumers open a package offline. It provides no confidentiality or authorship.
const formatV1Key = Uint8Array.of(
    0x83, 0x92, 0x51, 0x1a, 0x32, 0x2b, 0x05, 0x36,
    0xbf, 0xed, 0x56, 0x97, 0xbb, 0x3c, 0xcd, 0x6a,
    0x69, 0x83, 0x6f, 0x0d, 0x5b, 0xa5, 0x91, 0x85,
    0xee, 0x02, 0x22, 0x81, 0xd2, 0xe6, 0x25, 0x8b,
);

function releaseState(state: StateAddress): void {
    // In the pinned JS wrapper, secretstream state is a caller-owned heap address at runtime.
    const address = state as unknown as number;
    const heap = sodium.libsodium;
    const size = heap._crypto_secretstream_xchacha20poly1305_statebytes();
    heap.HEAPU8.fill(0, address, address + size);
    heap._free(address);
}

function associatedData(header: Uint8Array, sectionId: number): Uint8Array {
    const bytes = new Uint8Array(headerBytes + 4);
    bytes.set(header);
    view(bytes).setUint32(headerBytes, sectionId, true);
    return bytes;
}

export async function createHeader(indexLength: number): Promise<Uint8Array> {
    await sodium.ready;
    return buildHeader(sodium.randombytes_buf(16), indexLength);
}

export async function writeStream(
    sink: PackSink,
    header: Uint8Array,
    sectionId: number,
    source: PackSource,
): Promise<void> {
    await sodium.ready;
    const ad = associatedData(header, sectionId);
    const { state, header: streamHeader } = sodium.crypto_secretstream_xchacha20poly1305_init_push(formatV1Key);
    try {
        await sink.write(streamHeader);
        const size = source.size;
        for (let offset = 0; offset < Math.max(size, 1); offset += blockBytes) {
            const length = Math.min(blockBytes, size - offset);
            const last = offset + length === size;
            const plaintext = length ? await readExact(source, offset, length) : new Uint8Array();
            const tag = last
                ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
                : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
            await sink.write(sodium.crypto_secretstream_xchacha20poly1305_push(state, plaintext, ad, tag));
        }
    } finally {
        releaseState(state);
    }
}

export async function* readStream(
    source: PackSource,
    header: Uint8Array,
    sectionId: number,
    start: number,
    length: number,
): AsyncGenerator<Uint8Array> {
    await sodium.ready;
    const ad = associatedData(header, sectionId);
    const streamHeader = await readExact(source, start, streamHeaderBytes);
    const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(streamHeader, formatV1Key);
    try {
        const end = start + length;
        for (let offset = start + streamHeaderBytes; offset < end;) {
            const size = Math.min(cipherBlockBytes, end - offset);
            const ciphertext = await readExact(source, offset, size);
            offset += size;
            const result = sodium.crypto_secretstream_xchacha20poly1305_pull(state, ciphertext, ad);
            const tag = offset === end
                ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
                : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
            if (!result || result.tag !== tag) {
                throw new Error("Invalid .dndpack stream authentication or final tag");
            }
            yield result.message;
        }
    } finally {
        releaseState(state);
    }
}
