import { describe, expect, it } from "vitest";
import { validateReferences } from "../../../src/domain/content-pack/references";
import type { PackEntity, PackManifest } from "../../../src/domain/content-pack/schemas";

const header: PackManifest = {
    format: "dnd-dm-tools-pack",
    formatVersion: 1,
    packId: "campaign",
    version: 1,
    title: "Кампания",
    ruleset: "2024",
    dependencies: [{ packId: "books" }],
};

describe("dndpack references", () => {
    it("validates used Markdown link definitions and leaves unused definitions and code alone", () => {
        const note: PackEntity = {
            entityId: "campaign:note",
            kind: "note",
            name: { ru: "Заметка" },
            data: {
                markdown: [
                    "[Ссылка][fireball]",
                    "",
                    "[fireball]: dnd:books:fireball",
                    "[unused]: dnd:ignored:unused",
                    "",
                    "`[ложная ссылка](dnd:ignored:inline)`",
                    "",
                    "~~~markdown",
                    "[ложная ссылка](dnd:ignored:fence)",
                    "~~~",
                ].join("\r\n"),
            },
        };

        expect(validateReferences(header, [note])).toEqual([{
            code: "missing-target",
            sourceId: "campaign:note",
            targetId: "books:fireball",
            field: "data.markdown",
        }]);
        expect(validateReferences(header, [note], () => ({ kind: "spell", ruleset: "2024" }))).toEqual([]);
    });

    it("checks media types for an external audio asset", () => {
        const track: PackEntity = {
            entityId: "campaign:track",
            kind: "track",
            name: { ru: "Трек" },
            data: { loop: true, normalAudioId: "books:sound" },
        };

        expect(validateReferences(header, [track], () => ({
            kind: "asset", ruleset: "2024", mediaType: "image/png",
        }))).toEqual([{
            code: "wrong-media-type",
            sourceId: "campaign:track",
            targetId: "books:sound",
            field: "data.normalAudioId",
        }]);
    });
});
