// @vitest-environment node
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compressJson, readJson } from "../../../src/domain/content-pack/compression";

async function* blocks(...parts: Uint8Array[]): AsyncIterable<Uint8Array> {
    for (const part of parts) yield part;
}

describe("dndpack JSON compression", () => {
    it("round-trips UTF-8 JSON split into small input fragments", async () => {
        const value = { markdown: "## Сцена ☀️\r\n\r\n**Свет**" };
        const { bytes, rawLength } = compressJson(value, 1024);

        expect(rawLength).toBe(Buffer.byteLength(JSON.stringify(value)));
        await expect(readJson(blocks(bytes.subarray(0, 3), bytes.subarray(3)), 1024, rawLength)).resolves.toEqual(value);
    });

    it("rejects trailing input and unfinished DEFLATE streams", async () => {
        const bytes = deflateRawSync('{"safe":true}');
        const trailer = Uint8Array.of(0);

        await expect(readJson(blocks(Buffer.concat([bytes, trailer])), 1024)).rejects.toThrow();
        await expect(readJson(blocks(bytes, trailer), 1024)).rejects.toThrow();
        await expect(readJson(blocks(bytes.subarray(0, -1)), 1024)).rejects.toThrow();
    });

    it("enforces the maximum output and the exact decoded size", async () => {
        const json = JSON.stringify({ text: "hello".repeat(100) });
        const length = Buffer.byteLength(json);
        const bytes = deflateRawSync(json);

        await expect(readJson(blocks(bytes), length - 1)).rejects.toThrow();
        await expect(readJson(blocks(bytes), length + 1, length - 1)).rejects.toThrow();
        await expect(readJson(blocks(bytes), length + 1, length + 1)).rejects.toThrow();
        await expect(readJson(blocks(bytes), length - 1, length)).rejects.toThrow();
        expect(() => compressJson({ text: "☀️" }, 12)).toThrow();
    });

    it("rejects invalid UTF-8 and can decode the next valid JSON stream", async () => {
        const invalid = deflateRawSync(Uint8Array.of(0x22, 0xc2, 0x22));
        await expect(readJson(blocks(invalid), 1024)).rejects.toThrow();
        await expect(readJson(blocks(deflateRawSync('"Сцена"')), 1024)).resolves.toBe("Сцена");
    });
});
