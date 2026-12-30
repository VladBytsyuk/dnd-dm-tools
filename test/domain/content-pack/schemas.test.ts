import { describe, expect, it } from "vitest";
import { entityIdSchema, packEntitySchema, packManifestSchema } from "../../../src/domain/content-pack/schemas";

describe("dndpack v1 schemas", () => {
    it("accepts exact ASCII ID boundaries and rejects malformed segments", () => {
        const packId = `p${"a".repeat(79)}`;
        const localId = `i${"b".repeat(95)}`;
        expect(entityIdSchema.parse(`${packId}:${localId}`)).toBe(`${packId}:${localId}`);
        expect(entityIdSchema.parse("my-pack.1:entity_2")).toBe("my-pack.1:entity_2");

        for (const value of [
            `${packId}a:${localId}`,
            `${packId}:${localId}b`,
            "pack", "Pack:scene", "pack:", ":scene", ".pack:scene",
            "pack:_scene", "pack:scene:extra", "pack:scene\n", "pack:сцена",
        ]) {
            expect(entityIdSchema.safeParse(value).success).toBe(false);
        }
    });

    it("rejects unknown fields on the manifest, envelope and payload", () => {
        const manifest = { format: "dnd-dm-tools-pack", formatVersion: 1, packId: "book", version: 1, title: "Book", ruleset: "2014", dependencies: [] };
        const note = { entityId: "book:note", kind: "note", name: { en: "Note" }, data: { markdown: "" } };

        expect(packManifestSchema.safeParse(manifest).success).toBe(true);
        expect(packManifestSchema.safeParse({ ...manifest, entities: [] }).success).toBe(false);
        expect(packEntitySchema.safeParse(note).success).toBe(true);
        expect(packEntitySchema.safeParse({ ...note, localId: "note" }).success).toBe(false);
        expect(packEntitySchema.safeParse({ ...note, data: { ...note.data, filePath: "vault/note.md" } }).success).toBe(false);
    });
});

it("validates campaign-local IDs, graph endpoints and the active combatant", () => {
    const adventure = { entityId: "campaign:story", kind: "adventure", name: { en: "Adventure" }, data: {
        scenes: [{ sceneId: "campaign:scene", x: 0, y: 1 }],
        links: [{ edgeId: "edge", fromSceneId: "campaign:scene", toSceneId: "campaign:scene" }],
    } };
    expect(packEntitySchema.safeParse(adventure).success).toBe(true);
    expect(packEntitySchema.safeParse({ ...adventure, data: { ...adventure.data,
        scenes: [...adventure.data.scenes, ...adventure.data.scenes] } }).success).toBe(false);
    expect(packEntitySchema.safeParse({ ...adventure, data: { ...adventure.data,
        links: [{ ...adventure.data.links[0], toSceneId: "campaign:outside" }] } }).success).toBe(false);
    expect(packEntitySchema.safeParse({ ...adventure, data: { ...adventure.data,
        links: [...adventure.data.links, ...adventure.data.links] } }).success).toBe(false);
    expect(packEntitySchema.safeParse({ entityId: "campaign:battle", kind: "encounter", name: adventure.name, data: {
        participants: [], round: 1, activeParticipantId: "missing",
    } }).success).toBe(false);
    expect(packEntitySchema.safeParse({ entityId: "campaign:sheet", kind: "character-sheet", name: adventure.name, data: {
        tags: [], character: { name: { value: "Only a name" } },
    } }).success).toBe(false);
    expect(packEntitySchema.safeParse({ entityId: "campaign:sheet", kind: "character-sheet", name: adventure.name, data: {
        tags: [], externalLssId: "0123456789abcdef01234567",
    } }).success).toBe(true);
});
