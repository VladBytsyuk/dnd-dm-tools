// @vitest-environment node
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { openPack } from "../../../src/domain/content-pack";

async function openExample(name: string) {
    const bytes = await readFile(new URL(`../../../docs/v2/examples/${name}.dndpack`, import.meta.url));
    return openPack({
        size: bytes.length,
        async read(offset, length) {
            return bytes.subarray(offset, offset + length);
        },
    });
}

describe("published stage 1 examples", () => {
    it("opens both editions and verifies all campaign attachment streams", async () => {
        const book2014 = await openExample("book-2014");
        const book2024 = await openExample("book-2024");
        const campaign = await openExample("campaign-2024");

        expect(book2014.manifest.ruleset).toBe("2014");
        expect(book2024.manifest.ruleset).toBe("2024");
        expect(campaign.manifest.ruleset).toBe("2024");

        const older = await book2014.readEntities();
        const newer = await book2024.readEntities();
        const unresolved = await campaign.readEntities();
        expect(unresolved.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({ targetId: "book-2024:shared", code: "missing-target" }),
        ]));
        const adventure = await campaign.readEntities((id) => {
            const target = newer.entities.find(({ entityId }) => entityId === id);
            return target && { ruleset: book2024.manifest.ruleset, kind: target.kind };
        });

        expect(older.entities).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "spell" })]));
        expect(newer.entities).toEqual(expect.arrayContaining([expect.objectContaining({ entityId: "book-2024:shared", kind: "spell" })]));
        expect(adventure.entities).toEqual(expect.arrayContaining([
            expect.objectContaining({ entityId: "campaign-2024:shared", kind: "scene" }),
            expect.objectContaining({ kind: "note" }),
            expect.objectContaining({ kind: "track" }),
            expect.objectContaining({ kind: "asset" }),
        ]));
        expect(adventure.diagnostics.some(({ targetId }) => targetId === "book-2024:shared")).toBe(false);
        await expect(campaign.verifyAssets()).resolves.toBeUndefined();
    });
});

it("ships the portable campaign with a connected graph, both sound variants and an active encounter", async () => {
    const reader = await openExample("campaign-exchange-2024");
    const { entities } = await reader.readEntities();
    const adventure = entities.find(entity => entity.kind === "adventure");
    const playlist = entities.find(entity => entity.kind === "playlist");
    const character = entities.find(entity => entity.kind === "character-sheet");
    const encounter = entities.find(entity => entity.kind === "encounter");
    expect(adventure?.data).toMatchObject({
        scenes: [{ sceneId: "campaign-exchange-2024:shared" }, { sceneId: "campaign-exchange-2024:scene-1" }],
        links: [{ fromSide: "right", toSide: "left" }],
    });
    expect(playlist?.data).toMatchObject({ items: [
        { trackId: "campaign-exchange-2024:track-0" }, { trackId: "campaign-exchange-2024:track-0" },
    ] });
    expect(encounter?.data).toMatchObject({ round: 2, activeParticipantId: "scout", participants: [{ characterSheetId: character?.entityId }] });
    expect(character?.data).toMatchObject({ character: { name: { value: "Ива" } } });
    expect(entities.find(entity => entity.kind === "track")?.data).toMatchObject({
        normalAudioId: "campaign-exchange-2024:asset-0", combatAudioId: "campaign-exchange-2024:asset-1",
    });
    await expect(reader.verifyAssets()).resolves.toBeUndefined();
});
