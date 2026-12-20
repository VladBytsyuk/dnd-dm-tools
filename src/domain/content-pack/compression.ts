import { Deflate, deflateRaw, Inflate } from "pako";

const encoder = new TextEncoder();

export function compressJson(value: unknown, maxBytes: number): { rawLength: number; bytes: Uint8Array } {
    const json = JSON.stringify(value);
    if (json.length > maxBytes) {
        throw new Error(".dndpack JSON exceeds size limit");
    }
    const raw = encoder.encode(json);
    if (raw.byteLength > maxBytes) {
        throw new Error(".dndpack JSON exceeds size limit");
    }
    return { rawLength: raw.byteLength, bytes: deflateRaw(raw, { level: 6 }) };
}

export function compressRecords(records: readonly unknown[], maxBytes: number): {
    rawLength: number;
    bytes: Uint8Array;
} {
    const deflater = new Deflate({ raw: true, level: 6 });
    let rawLength = 0;
    let pending = "[";

    function flush(final: boolean): void {
        if (rawLength + pending.length > maxBytes) {
            throw new Error(".dndpack JSON exceeds size limit");
        }
        const bytes = encoder.encode(pending);
        rawLength += bytes.byteLength;
        if (rawLength > maxBytes) {
            throw new Error(".dndpack JSON exceeds size limit");
        }
        if (!deflater.push(bytes, final)) {
            throw new Error("Cannot compress .dndpack JSON");
        }
        pending = "";
    }

    for (const [index, record] of records.entries()) {
        if (index) pending += ",";
        pending += JSON.stringify(record);
        if (pending.length >= 32 * 1024) flush(false);
    }
    pending += "]";
    flush(true);
    return { rawLength, bytes: deflater.result };
}

export async function readJson(
    source: AsyncIterable<Uint8Array>,
    maxBytes: number,
    expectedLength?: number,
): Promise<unknown> {
    const limit = expectedLength ?? maxBytes;
    if (limit > maxBytes) {
        throw new Error(".dndpack JSON exceeds size limit");
    }

    const inflater = new Inflate({ raw: true, chunkSize: 64 * 1024 }) as Inflate & {
        ended: boolean;
        strm: { avail_in: number };
    };
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let json = "";
    let total = 0;
    inflater.onData = (block) => {
        total += block.byteLength;
        if (total > limit) {
            throw new Error("Uncompressed .dndpack JSON exceeds size limit");
        }
        json += decoder.decode(block as Uint8Array, { stream: true });
    };
    // Keep only our bounded output. Do not ask pako to concatenate the chunks.
    inflater.onEnd = (status) => { inflater.err = status; };

    for await (const block of source) {
        if (!inflater.push(block) || inflater.strm.avail_in !== 0) {
            throw new Error("Invalid .dndpack DEFLATE stream");
        }
    }
    if (!inflater.ended || inflater.err || (expectedLength !== undefined && total !== expectedLength)) {
        throw new Error("Incomplete .dndpack DEFLATE stream or incorrect decoded length");
    }

    json += decoder.decode();
    return JSON.parse(json) as unknown;
}
