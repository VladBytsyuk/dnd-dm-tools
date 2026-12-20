import { z } from "zod";
import { localIdSchema, packManifestSchema } from "./schemas";

const MiB = 1024 * 1024;

export const packLimits = {
    fileBytes: 1024 * MiB,
    indexStoredBytes: 4 * MiB,
    indexBytes: 8 * MiB,
    entityBytes: 32 * MiB,
    entityStoredBytes: 33 * MiB,
    assetBytes: 512 * MiB,
    assetCount: 10_000,
    totalBytes: 1024 * MiB,
} as const;

export const headerBytes = 32;
export const blockBytes = 64 * 1024;
export const streamHeaderBytes = 24;
export const tagBytes = 17;
export const cipherBlockBytes = blockBytes + tagBytes;

const magic = Uint8Array.of(0x44, 0x4e, 0x44, 0x50, 0x41, 0x43, 0x4b, 0);
const formatVersion = 1;
const minimumStreamBytes = streamHeaderBytes + tagBytes;

export interface PackSource {
    /** Size and range contents must stay stable for the lifetime of a reader or writer. */
    readonly size: number;
    read(offset: number, length: number): Promise<Uint8Array>;
}

export interface PackSink {
    write(bytes: Uint8Array): Promise<void>;
}

export function byteArraySource(bytes: Uint8Array): PackSource {
    return {
        size: bytes.byteLength,
        async read(offset, length) {
            return bytes.subarray(offset, offset + length);
        },
    };
}

export async function readExact(source: PackSource, offset: number, length: number): Promise<Uint8Array> {
    const bytes = await source.read(offset, length);
    if (bytes.byteLength !== length) {
        throw new Error("Truncated .dndpack");
    }
    return bytes;
}

export function view(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function storedLength(plainLength: number): number {
    return streamHeaderBytes + plainLength + Math.max(1, Math.ceil(plainLength / blockBytes)) * tagBytes;
}

function checkFraming(length: number): void {
    const framedBytes = length - streamHeaderBytes;
    const last = framedBytes % cipherBlockBytes || cipherBlockBytes;
    if (length < minimumStreamBytes || last < tagBytes || (last === tagBytes && framedBytes > tagBytes)) {
        throw new Error("Invalid .dndpack stream length");
    }
}

export function buildHeader(buildId: Uint8Array, indexLength: number): Uint8Array {
    checkIndexLength(indexLength);
    const bytes = new Uint8Array(headerBytes);
    bytes.set(magic);
    view(bytes).setUint16(8, formatVersion, true);
    bytes.set(buildId, 12);
    view(bytes).setUint32(28, indexLength, true);
    return bytes;
}

export function readHeader(bytes: Uint8Array, size: number): number {
    if (!magic.every((value, i) => bytes[i] === value)) {
        throw new Error("Invalid .dndpack signature");
    }
    const fields = view(bytes);
    if (fields.getUint16(8, true) !== formatVersion || fields.getUint16(10, true) !== 0) {
        throw new Error("Unsupported .dndpack header");
    }
    const length = fields.getUint32(28, true);
    checkIndexLength(length);
    if (headerBytes + length > size) {
        throw new Error("Truncated .dndpack index");
    }
    return length;
}

function checkIndexLength(length: number): void {
    if (length > packLimits.indexStoredBytes) {
        throw new Error(".dndpack index exceeds size limit");
    }
    checkFraming(length);
}

export function checkFileSize(size: number): void {
    if (!Number.isSafeInteger(size) || size > packLimits.fileBytes) {
        throw new Error(".dndpack file exceeds size limit");
    }
    if (size < headerBytes + minimumStreamBytes) {
        throw new Error("Truncated .dndpack header or index");
    }
}

const sectionFields = {
    id: z.int().min(1).max(packLimits.assetCount + 1),
    offset: z.int().min(0).max(packLimits.fileBytes),
};

const entitySectionSchema = z.strictObject({
    ...sectionFields,
    kind: z.literal("entities"),
    codec: z.literal("deflate"),
    rawLength: z.int().min(1).max(packLimits.entityBytes),
    storedLength: z.int().min(minimumStreamBytes).max(packLimits.entityStoredBytes),
});

const assetSectionSchema = z.strictObject({
    ...sectionFields,
    kind: z.literal("asset"),
    localId: localIdSchema,
    codec: z.literal("none"),
    rawLength: z.int().min(0).max(packLimits.assetBytes),
    storedLength: z.int().min(minimumStreamBytes).max(storedLength(packLimits.assetBytes)),
});

export type AssetSection = z.infer<typeof assetSectionSchema>;

export const indexSchema = z.strictObject({
    manifest: packManifestSchema,
    sections: z.array(z.discriminatedUnion("kind", [entitySectionSchema, assetSectionSchema]))
        .max(packLimits.assetCount + 1),
});

export type PackIndex = z.infer<typeof indexSchema>;

export function checkSections(index: PackIndex, dataBytes: number): void {
    let offset = 0;
    let rawBytes = 0;
    const assetIds = new Set<string>();

    for (const [i, section] of index.sections.entries()) {
        if (section.id !== i + 1 || section.offset !== offset) {
            throw new Error("Invalid .dndpack section order or offset");
        }
        checkFraming(section.storedLength);
        offset += section.storedLength;
        rawBytes += section.rawLength;
        if (offset > dataBytes || rawBytes > packLimits.totalBytes) {
            throw new Error(".dndpack sections exceed size limits");
        }

        if (section.kind === "entities") {
            if (i !== 0) {
                throw new Error("Unexpected .dndpack entity section");
            }
        } else {
            if (assetIds.has(section.localId) || section.storedLength !== storedLength(section.rawLength)) {
                throw new Error(`Invalid .dndpack asset section: ${section.localId}`);
            }
            assetIds.add(section.localId);
        }
    }

    if (assetIds.size > packLimits.assetCount || offset !== dataBytes) {
        throw new Error("Invalid .dndpack section count or file length");
    }
}
