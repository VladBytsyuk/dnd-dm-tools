// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
    openPack,
    writePack,
    type PackEntity,
    type PackManifest,
    type PackSource,
} from "../../../src/domain/content-pack";

function manifest(packId: string, ruleset: PackManifest["ruleset"] = "2024"): PackManifest {
    return {
        format: "dnd-dm-tools-pack",
        formatVersion: 1,
        packId,
        version: 1,
        title: packId,
        ruleset,
        dependencies: [],
    };
}

function spell(packId: string): Extract<PackEntity, { kind: "spell" }> {
    return {
        entityId: `${packId}:shared`,
        kind: "spell",
        name: { ru: "Искра", en: "Spark" },
        source: {
            name: "Синтетический источник",
            code: "TEST",
            pages: "12–13",
            group: { name: "Проверка", code: "QA" },
            homebrew: false,
        },
        data: {
            level: 0,
            school: "Воплощение",
            additionalType: "",
            components: { v: false, m: "" },
            time: "1 действие",
            range: "30 футов",
            duration: "Мгновенно",
            concentration: false,
            description: "Первая строка.\r\n\r\n**Искра**.",
            upper: "",
            classes: [
                { entityId: "classes:mage", label: "Маг", icon: "wand", class: "mage" },
                { entityId: "classes:bard", label: "Бард" },
            ],
            subclasses: [{ entityId: "classes:ember", label: "Уголь" }],
        },
    };
}

function source(bytes: Uint8Array): PackSource {
    return {
        size: bytes.length,
        async read(offset, length) {
            return bytes.slice(offset, offset + length);
        },
    };
}

async function encode(
    header: PackManifest,
    entities: PackEntity[] = [],
    assets?: ReadonlyMap<string, PackSource>,
): Promise<Uint8Array> {
    const blocks: Uint8Array[] = [];
    await writePack({ manifest: header, entities, assets }, {
        async write(bytes) {
            blocks.push(bytes.slice());
        },
    });
    return new Uint8Array(Buffer.concat(blocks));
}

async function bytesFrom(blocks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    for await (const part of blocks) {
        parts.push(part);
    }
    return new Uint8Array(Buffer.concat(parts));
}

const audio = Uint8Array.from({ length: 2 * 65_536 + 13 }, (_, position) => position % 251);
const combat = Uint8Array.of(0, 255, 0, 128, 63);
const markdown = [
    "# Сцена 🌙",
    "",
    "[Искра](dnd:book:shared) и [Сцена](dnd:campaign:shared)",
    "![Звук](dnd:campaign:audio-main)",
    "[Ссылка на книгу][book]",
    "",
    "[book]: dnd:book:shared",
    "[unused]: dnd:ignored:unused",
    "",
    "`[не ссылка](dnd:ignored:literal)`",
    "~~~md",
    "[не ссылка](dnd:ignored:code)",
    "~~~",
].join("\r\n");

const campaign: PackEntity[] = [
    {
        entityId: "campaign:shared",
        kind: "scene",
        name: { ru: "Сцена" },
        data: {
            campaignName: "Кампания",
            description: "",
            noteId: "campaign:note",
            trackId: "campaign:track",
            encounterIds: ["encounters:second", "encounters:first"],
        },
    },
    {
        entityId: "campaign:note",
        kind: "note",
        name: { ru: "Заметка" },
        data: { markdown },
    },
    {
        entityId: "campaign:track",
        kind: "track",
        name: { ru: "Трек" },
        data: {
            atmosphere: "",
            loop: false,
            normalAudioId: "campaign:audio-main",
            combatAudioId: "campaign:audio-combat",
        },
    },
    {
        entityId: "campaign:audio-main",
        kind: "asset",
        name: { ru: "Звуковой фон" },
        data: { fileName: "quiet.mp3", mediaType: "audio/mpeg", byteLength: audio.length },
    },
    {
        entityId: "campaign:audio-combat",
        kind: "asset",
        name: { ru: "Боевой фон" },
        data: { fileName: "battle.mp3", mediaType: "audio/mpeg", byteLength: combat.length },
    },
];

const campaignManifest = {
    ...manifest("campaign"),
    dependencies: [{ packId: "book", title: "Книга" }, { packId: "encounters" }],
};
const campaignAssets = new Map([["audio-main", source(audio)], ["audio-combat", source(combat)]]);

describe("dndpack v1", () => {
    it("round-trips two 2024 packs with overlapping local IDs, full references, Markdown and attachment bytes", async () => {
        const bookManifest = { ...manifest("book"), dependencies: [{ packId: "classes" }] };
        const bookReader = await openPack(source(await encode(bookManifest, [spell("book")])));
        const campaignReader = await openPack(source(await encode(campaignManifest, campaign, campaignAssets)));
        expect(bookReader.manifest).toEqual(bookManifest);
        expect(campaignReader.manifest).toEqual(campaignManifest);

        const bookResult = await bookReader.readEntities();
        expect(bookResult.entities).toEqual([spell("book")]);
        expect(bookResult.diagnostics.map(({ targetId, code }) => [targetId, code])).toEqual([
            ["classes:mage", "missing-target"],
            ["classes:bard", "missing-target"],
            ["classes:ember", "missing-target"],
        ]);
        const unresolvedCampaign = await campaignReader.readEntities();
        expect(unresolvedCampaign.entities).toEqual(campaign);
        expect(unresolvedCampaign.diagnostics).not.toHaveLength(0);

        const resolve = vi.fn((id: string) => {
            const record = bookResult.entities.find((entity) => entity.entityId === id);
            return record && { kind: record.kind, ruleset: bookReader.manifest.ruleset };
        });
        const resolvedCampaign = await campaignReader.readEntities(resolve);
        expect(resolve).toHaveBeenCalledWith("book:shared");
        expect(resolvedCampaign.entities).toEqual(campaign);
        expect(resolvedCampaign.diagnostics.map(({ targetId }) => targetId)).toEqual([
            "encounters:second",
            "encounters:first",
        ]);
        expect(await bytesFrom(campaignReader.readAsset("audio-main"))).toEqual(audio);
        expect(await bytesFrom(campaignReader.readAsset("audio-combat"))).toEqual(combat);
        await expect(campaignReader.verifyAssets()).resolves.toBeUndefined();
    });

    it.each(["2014", "2024"] as const)("reads an independent %s package offline", async (ruleset) => {
        const header = { ...manifest(`book-${ruleset}`, ruleset), dependencies: [{ packId: "classes" }] };
        const entities = [spell(header.packId)];
        const reader = await openPack(source(await encode(header, entities)));

        expect(reader.manifest).toEqual(header);
        expect((await reader.readEntities()).entities).toEqual(entities);
        await expect(reader.verifyAssets()).resolves.toBeUndefined();
    });

    it("reads a package with a manifest and no entities or attachments", async () => {
        const header = manifest("empty");
        const reader = await openPack(source(await encode(header)));

        expect(reader.manifest).toEqual(header);
        expect(await reader.readEntities()).toEqual({ entities: [], diagnostics: [] });
        await expect(reader.verifyAssets()).resolves.toBeUndefined();
    });

    it("opens the manifest using only the header and index ranges", async () => {
        const bytes = await encode(campaignManifest, campaign, campaignAssets);
        const indexEnd = 32 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(28, true);
        const read = vi.fn(source(bytes).read);
        const reader = await openPack({ size: bytes.length, read });

        expect(reader.manifest).toEqual(campaignManifest);
        expect(bytes.length - indexEnd).toBeGreaterThan(audio.length);
        expect(read).toHaveBeenCalled();
        expect(read.mock.calls[0]).toEqual([0, 32]);
        for (const [offset, length] of read.mock.calls) {
            expect(offset + length).toBeLessThanOrEqual(indexEnd);
        }
    });

    it.each([0, 65_536, 65_537])("checks the last block of an attachment with %i bytes", async (length) => {
        const asset: PackEntity = {
            entityId: "book:file",
            kind: "asset",
            name: { en: "Attachment" },
            data: { fileName: "test.bin", mediaType: "application/octet-stream", byteLength: length },
        };
        const original = audio.slice(0, length);
        const file = await encode(manifest("book"), [asset], new Map([["file", source(original)]]));
        const reader = await openPack(source(file));

        expect(await bytesFrom(reader.readAsset("file"))).toEqual(original);
        await expect(reader.verifyAssets()).resolves.toBeUndefined();
    });

    it("can preview a valid manifest while later rejecting damaged audio", async () => {
        const bytes = await encode(campaignManifest, campaign, campaignAssets);
        bytes[bytes.length - 1] ^= 1;
        const reader = await openPack(source(bytes));

        expect(reader.manifest).toEqual(campaignManifest);
        await expect(reader.verifyAssets()).rejects.toThrow();
    });

    it("rejects a damaged index and a truncated file", async () => {
        const bytes = await encode(campaignManifest, campaign, campaignAssets);
        const damaged = bytes.slice();
        damaged[32 + 24] ^= 1;
        await expect(openPack(source(damaged))).rejects.toThrow();
        await expect(openPack(source(bytes.slice(0, -1)))).rejects.toThrow();
    });

    it("rejects unsupported versions and oversized inputs before reading large ranges", async () => {
        const bytes = await encode(manifest("book"));
        const header = new DataView(bytes.buffer, bytes.byteOffset);
        header.setUint16(8, 2, true);
        await expect(openPack(source(bytes))).rejects.toThrow();

        const read = vi.fn(source(bytes).read);
        await expect(openPack({ size: 1024 ** 3 + 1, read })).rejects.toThrow();
        expect(read).not.toHaveBeenCalled();

        header.setUint16(8, 1, true);
        header.setUint32(28, 4 * 1024 ** 2 + 1, true);
        await expect(openPack({ size: 10 * 1024 ** 2, read })).rejects.toThrow();
        expect(read.mock.calls).toEqual([[0, 32]]);
    });

    it("rejects an oversized attachment without opening its source", async () => {
        const byteLength = 512 * 1024 ** 2 + 1;
        const asset: PackEntity = {
            entityId: "book:file",
            kind: "asset",
            name: { en: "Oversized attachment" },
            data: { fileName: "large.bin", mediaType: "application/octet-stream", byteLength },
        };
        const read = vi.fn(async () => new Uint8Array());
        await expect(encode(manifest("book"), [asset], new Map([["file", { size: byteLength, read }]]))).rejects.toThrow();
        expect(read).not.toHaveBeenCalled();
    });

    it("rejects a duplicate local ID across kinds and the wrong entity prefix", async () => {
        const note: PackEntity = {
            entityId: "campaign:shared",
            kind: "note",
            name: { ru: "Повтор" },
            data: { markdown: "" },
        };

        await expect(encode(campaignManifest, [...campaign, note], campaignAssets)).rejects.toThrow();
        await expect(encode(campaignManifest, [{ ...note, entityId: "other:shared" }])).rejects.toThrow();
    });

    it("rejects an unknown ruleset and invalid dependency manifests", async () => {
        const badRuleset = { ...manifest("book"), ruleset: "2015" } as unknown as PackManifest;
        await expect(encode(badRuleset)).rejects.toThrow();

        await expect(encode(manifest("campaign"), campaign, campaignAssets)).rejects.toThrow();
        const withExtra = { ...campaignManifest, dependencies: [...campaignManifest.dependencies, { packId: "extra" }] };
        await expect(encode(withExtra, campaign, campaignAssets)).rejects.toThrow();
        const withDuplicate = { ...campaignManifest, dependencies: [...campaignManifest.dependencies, { packId: "book", title: "Повтор" }] };
        await expect(encode(withDuplicate, campaign, campaignAssets)).rejects.toThrow();
        const withSelf = { ...campaignManifest, dependencies: [...campaignManifest.dependencies, { packId: "campaign" }] };
        await expect(encode(withSelf, campaign, campaignAssets)).rejects.toThrow();
    });

    it("preserves references to dependencies whose edition or kind is incompatible", async () => {
        const header = { ...manifest("book"), dependencies: [{ packId: "classes" }] };
        const entities = [spell("book")];
        const reader = await openPack(source(await encode(header, entities)));
        const valid = await reader.readEntities((id) => ({ ruleset: "2024", kind: id.endsWith(":ember") ? "subclass" : "class" }));
        const wrongRuleset = await reader.readEntities((id) => ({ ruleset: "2014", kind: id.endsWith(":ember") ? "subclass" : "class" }));
        const wrongKind = await reader.readEntities(() => ({ ruleset: "2024", kind: "asset" }));

        expect(valid.diagnostics).toEqual([]);
        expect(wrongRuleset.diagnostics.map(({ code }) => code)).toEqual(Array(3).fill("wrong-ruleset"));
        expect(wrongKind.diagnostics.map(({ code }) => code)).toEqual(Array(3).fill("wrong-kind"));
        expect(wrongRuleset.entities).toEqual(entities);
        expect(wrongKind.entities).toEqual(entities);
    });

    it("rejects missing or mismatched attachment bytes and a wrong local target type", async () => {
        await expect(encode(campaignManifest, campaign)).rejects.toThrow();
        const mismatched = new Map(campaignAssets).set("audio-main", source(Uint8Array.of(1)));
        await expect(encode(campaignManifest, campaign, mismatched)).rejects.toThrow();

        const wrongTarget = campaign.map((entity): PackEntity => entity.kind === "scene"
            ? { ...entity, data: { ...entity.data, noteId: "campaign:track" } }
            : entity);
        await expect(encode(campaignManifest, wrongTarget, campaignAssets)).rejects.toThrow();
    });
});
