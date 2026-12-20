import { compressJson, compressRecords, readJson } from "./compression";
import {
    byteArraySource, checkFileSize, checkSections, headerBytes, indexSchema,
    packLimits, readExact, readHeader, storedLength,
} from "./format";
import type { AssetSection, PackIndex, PackSink, PackSource } from "./format";
import { validateReferences } from "./references";
import type { ReferenceDiagnostic, ResolveExternalEntity } from "./references";
import { maxPackEntities, packEntitiesSchema, packEntitySchema, packManifestSchema } from "./schemas";
import type { PackEntity, PackManifest } from "./schemas";
import { createHeader, readStream, writeStream } from "./streams";

export { byteArraySource, packLimits } from "./format";
export type { PackSink, PackSource } from "./format";
export type { ReferenceDiagnostic, ReferenceTarget, ResolveExternalEntity } from "./references";
export { entityIdSchema, localIdSchema, packEntitySchema, packIdSchema, packManifestSchema } from "./schemas";
export type { PackEntity, PackManifest } from "./schemas";

export interface PackInput {
    readonly manifest: PackManifest;
    readonly entities: readonly PackEntity[];
    /** Byte sources keyed by asset localId. Sources must stay stable until writing finishes. */
    readonly assets?: ReadonlyMap<string, PackSource>;
}

export interface PackReader {
    readonly manifest: PackManifest;
    readEntities(resolve?: ResolveExternalEntity): Promise<{
        entities: PackEntity[];
        diagnostics: ReferenceDiagnostic[];
    }>;
    /** Streams authenticated blocks of one asset. Finish iteration to verify the entire asset. */
    readAsset(localId: string): AsyncIterable<Uint8Array>;
    /** Validates the entity graph and consumes every asset before an importer commits. */
    verifyAssets(): Promise<void>;
}

function assetsOf(manifest: PackManifest, entities: readonly PackEntity[]): Map<string, number> {
    const assets = new Map<string, number>();
    for (const entity of entities) {
        if (entity.kind === "asset") {
            assets.set(entity.entityId.slice(manifest.packId.length + 1), entity.data.byteLength);
        }
    }
    return assets;
}

function checkAssets(expected: Map<string, number>, sizes: ReadonlyMap<string, number>): void {
    for (const [id, size] of expected) {
        if (sizes.get(id) !== size) {
            throw new Error(`Missing .dndpack asset or length mismatch: ${id}`);
        }
    }
    if (expected.size !== sizes.size) {
        throw new Error("Unexpected .dndpack asset without matching entity");
    }
}

export async function writePack(input: PackInput, sink: PackSink): Promise<void> {
    const manifest = packManifestSchema.parse(input.manifest);
    const entities = packEntitiesSchema.parse(input.entities);
    validateReferences(manifest, entities);

    const assets = input.assets ?? new Map<string, PackSource>();
    if (assets.size > packLimits.assetCount) {
        throw new Error(".dndpack asset count exceeds limit");
    }
    const assetSizes = new Map(Array.from(assets, ([id, source]) => [id, source.size]));
    checkAssets(assetsOf(manifest, entities), assetSizes);

    const sections: PackIndex["sections"] = [];
    const sources: PackSource[] = [];
    let offset = 0;

    if (entities.length) {
        const compressed = compressRecords(entities, packLimits.entityBytes);
        const length = storedLength(compressed.bytes.byteLength);
        sections.push({
            id: 1, kind: "entities", codec: "deflate", offset, rawLength: compressed.rawLength, storedLength: length,
        });
        sources.push(byteArraySource(compressed.bytes));
        offset += length;
    }
    for (const [localId, source] of assets) {
        const size = assetSizes.get(localId)!;
        const length = storedLength(size);
        sections.push({
            id: sections.length + 1, kind: "asset", codec: "none", localId,
            offset, rawLength: size, storedLength: length,
        });
        sources.push({ size, read: source.read.bind(source) });
        offset += length;
    }

    const index = indexSchema.parse({ manifest, sections });
    checkSections(index, offset);
    const compressedIndex = compressJson(index, packLimits.indexBytes).bytes;
    const indexLength = storedLength(compressedIndex.byteLength);
    const header = await createHeader(indexLength);
    checkFileSize(headerBytes + indexLength + offset);

    await sink.write(header.slice());
    await writeStream(sink, header, 0, byteArraySource(compressedIndex));
    for (const [i, source] of sources.entries()) {
        await writeStream(sink, header, i + 1, source);
    }
}

export async function openPack(source: PackSource): Promise<PackReader> {
    const size = source.size;
    checkFileSize(size);
    const header = Uint8Array.from(await readExact(source, 0, headerBytes));
    const indexLength = readHeader(header, size);
    const base = headerBytes + indexLength;
    const index = indexSchema.parse(await readJson(
        readStream(source, header, 0, headerBytes, indexLength),
        packLimits.indexBytes,
    ));
    checkSections(index, size - base);

    const assetSections = new Map<string, AssetSection>();
    for (const section of index.sections) {
        if (section.kind === "asset") {
            assetSections.set(section.localId, section);
        }
    }
    const assetSizes = new Map(Array.from(assetSections, ([id, section]) => [id, section.rawLength]));
    const entitySection = index.sections[0]?.kind === "entities" ? index.sections[0] : undefined;

    async function readEntities(resolve?: ResolveExternalEntity) {
        const parsed = entitySection
            ? await readJson(
                readStream(source, header, entitySection.id, base + entitySection.offset, entitySection.storedLength),
                packLimits.entityBytes,
                entitySection.rawLength,
            )
            : [];
        if (!Array.isArray(parsed) || parsed.length > maxPackEntities) {
            throw new Error("Invalid .dndpack entities or entity count exceeds limit");
        }
        // JSON already owns these records. Validate each without retaining a second copy of the array.
        for (const entity of parsed) packEntitySchema.parse(entity);
        const entities = parsed as PackEntity[];
        const diagnostics = validateReferences(index.manifest, entities, resolve);
        checkAssets(assetsOf(index.manifest, entities), assetSizes);
        return { entities, diagnostics };
    }

    function readAsset(localId: string): AsyncIterable<Uint8Array> {
        const section = assetSections.get(localId);
        if (!section) {
            throw new Error(`Unknown .dndpack asset: ${localId}`);
        }
        return readStream(source, header, section.id, base + section.offset, section.storedLength);
    }

    return {
        manifest: packManifestSchema.parse(index.manifest),
        readEntities,
        readAsset,
        async verifyAssets() {
            await readEntities();
            for (const localId of assetSections.keys()) {
                for await (const _block of readAsset(localId)) {
                    // Exhaust the stream so its final authentication tag is verified.
                }
            }
        },
    };
}
