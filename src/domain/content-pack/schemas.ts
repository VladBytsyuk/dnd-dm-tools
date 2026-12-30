import { artifactDataSchema } from "./artifactSchema";
import { raceDataSchema, subraceDataSchema } from "./raceSchema";
import { z } from "zod";
import { monsterDataSchema } from "./monsterSchema";
import { backgroundDataSchema } from "./backgroundSchema";
import { classDataSchema, subclassDataSchema } from "./classSchema";

import { entityIdSchema, packIdSchema } from "./identity";
import { adventureDataSchema, characterSheetDataSchema, encounterDataSchema, playlistDataSchema } from "./campaignSchema";

export { entityIdSchema, localIdSchema, packIdSchema } from "./identity";
export const rulesetSchema = z.enum(["2014", "2024"]);

const nonBlank = z.string().regex(/\S/);
const dependencySchema = z.strictObject({
    packId: packIdSchema,
    title: nonBlank.optional(),
});

export const packManifestSchema = z.strictObject({
    format: z.literal("dnd-dm-tools-pack"),
    formatVersion: z.literal(1),
    packId: packIdSchema,
    version: z.int().min(1),
    title: nonBlank,
    ruleset: rulesetSchema,
    description: z.string().optional(),
    license: nonBlank.optional(),
    dependencies: z.array(dependencySchema).meta({ uniqueItems: true }),
}).superRefine((manifest, ctx) => {
    const seen = new Set([manifest.packId]);
    manifest.dependencies.forEach(({ packId }, index) => {
        if (seen.has(packId)) {
            ctx.addIssue({
                code: "custom",
                path: ["dependencies", index, "packId"],
                message: packId === manifest.packId ? "A pack cannot depend on itself" : "Duplicate dependency packId",
            });
        }
        seen.add(packId);
    });
}).meta({ title: "D&D DM Tools pack manifest v1" });

const name = z.strictObject({
    ru: nonBlank.optional(),
    en: nonBlank.optional(),
}).refine(value => value.ru !== undefined || value.en !== undefined, "At least one name is required")
    .meta({ minProperties: 1 });

const source = z.strictObject({
    name: nonBlank,
    code: nonBlank.optional(),
    pages: nonBlank.optional(),
    group: z.strictObject({ name: z.string(), code: z.string() }).optional(),
    homebrew: z.boolean().optional(),
});

const envelope = {
    entityId: entityIdSchema,
    name,
    source: source.optional(),
};

const classLink = z.strictObject({
    entityId: entityIdSchema,
    label: z.string().optional(),
    icon: z.string().optional(),
    class: z.string().optional(),
});

const spell = z.strictObject({
    ...envelope,
    kind: z.literal("spell"),
    data: z.strictObject({
        level: z.int().min(0).max(9),
        school: z.string(),
        additionalType: z.string().optional(),
        components: z.strictObject({
            v: z.boolean().optional(),
            s: z.boolean().optional(),
            m: z.string().optional(),
        }),
        time: z.string(),
        range: z.string(),
        duration: z.string(),
        concentration: z.boolean().optional(),
        ritual: z.boolean().optional(),
        description: z.string(),
        upper: z.string().optional(),
        classes: z.array(classLink).optional(),
        subclasses: z.array(classLink).optional(),
    }),
});

const feat = z.strictObject({
    ...envelope,
    kind: z.literal("feat"),
    data: z.strictObject({
        requirements: z.string(),
        description: z.string(),
        homebrew: z.boolean().optional(),
    }),
});

const equipment = z.strictObject({
    ...envelope,
    kind: z.literal("equipment"),
    data: z.strictObject({
        price: z.string().optional(),
        weight: z.number().optional(),
        description: z.string(),
        categories: z.array(z.string()),
        homebrew: z.boolean().optional(),
    }),
});

const itemType = z.strictObject({ name: z.string(), order: z.int().optional() });
const weapon = z.strictObject({
    ...envelope,
    kind: z.literal("weapon"),
    data: z.strictObject({
        type: itemType,
        damage: z.strictObject({ dice: z.string().optional(), type: z.string() }),
        price: z.string(), weight: z.number(), homebrew: z.boolean().optional(),
        mastery2024: z.string().optional(),
        special: z.string().optional(), description: z.string().optional(),
        properties: z.array(z.strictObject({ name: z.string(), entityId: entityIdSchema.optional(),
            distance: z.string().optional(), description: z.string() })),
    }),
});
const armor = z.strictObject({
    ...envelope,
    kind: z.literal("armor"),
    data: z.strictObject({
        type: itemType, armorClass: z.string(), price: z.string(), weight: z.number(),
        description: z.string(), disadvantage: z.boolean().optional(), requirement: z.number().optional(), duration: z.string(),
    }),
});

const artifact = z.strictObject({ ...envelope, kind: z.literal("magic-item"), data: artifactDataSchema });
const race = z.strictObject({ ...envelope, kind: z.literal("race"), data: raceDataSchema });
const subrace = z.strictObject({ ...envelope, kind: z.literal("subrace"), data: subraceDataSchema });
const monster = z.strictObject({ ...envelope, kind: z.literal("monster"), data: monsterDataSchema });
const background = z.strictObject({ ...envelope, kind: z.literal("background"), data: backgroundDataSchema });
const characterClass = z.strictObject({ ...envelope, kind: z.literal("class"), data: classDataSchema });
const subclass = z.strictObject({ ...envelope, kind: z.literal("subclass"), data: subclassDataSchema });

const ruleGroup = z.strictObject({ ...envelope, kind: z.literal("rule-group"), data: z.strictObject({
    order: z.number(), description: z.string().optional(), parentId: entityIdSchema.optional(),
    group: z.string().optional(), icon: z.string().optional(),
}) });
const rule = z.strictObject({ ...envelope, kind: z.literal("rule"), data: z.strictObject({
    order: z.number(), description: z.string().optional(), groupId: entityIdSchema.optional(),
    group: z.string().optional(), icon: z.string().optional(),
}) });
const condition = z.strictObject({ ...envelope, kind: z.literal("condition"), data: z.strictObject({
    order: z.number(), description: z.string().optional(), groupId: entityIdSchema.optional(),
    group: z.string().optional(), icon: z.string().optional(), code: z.string().optional(),
}) });

const scene = z.strictObject({
    ...envelope,
    kind: z.literal("scene"),
    data: z.strictObject({
        description: z.string().optional(),
        campaignName: z.string().optional(),
        noteId: entityIdSchema.optional(),
        trackId: entityIdSchema.optional(),
        encounterIds: z.array(entityIdSchema)
            .refine(ids => new Set(ids).size === ids.length, "Duplicate encounter ID")
            .meta({ uniqueItems: true }),
    }),
});

const note = z.strictObject({
    ...envelope,
    kind: z.literal("note"),
    data: z.strictObject({ markdown: z.string() }),
});

const track = z.strictObject({
    ...envelope,
    kind: z.literal("track"),
    data: z.strictObject({
        atmosphere: z.string().optional(),
        normalAudioId: entityIdSchema.optional(),
        combatAudioId: entityIdSchema.optional(),
        loop: z.boolean(),
    }),
});

const asset = z.strictObject({
    ...envelope,
    kind: z.literal("asset"),
    data: z.strictObject({
        fileName: nonBlank,
        mediaType: z.string().regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?![\s\S])/),
        byteLength: z.int().min(0),
    }),
});

const adventure = z.strictObject({ ...envelope, kind: z.literal("adventure"), data: adventureDataSchema });
const playlist = z.strictObject({ ...envelope, kind: z.literal("playlist"), data: playlistDataSchema });
const encounter = z.strictObject({ ...envelope, kind: z.literal("encounter"), data: encounterDataSchema });
const characterSheet = z.strictObject({ ...envelope, kind: z.literal("character-sheet"), data: characterSheetDataSchema });

export const packCampaignPayloadsSchema = z.discriminatedUnion("kind", [
    ruleGroup.pick({ kind: true, data: true }),
    adventure.pick({ kind: true, data: true }), scene.pick({ kind: true, data: true }),
    playlist.pick({ kind: true, data: true }), track.pick({ kind: true, data: true }),
    asset.pick({ kind: true, data: true }), note.pick({ kind: true, data: true }),
    encounter.pick({ kind: true, data: true }), characterSheet.pick({ kind: true, data: true }),
]).meta({ title: "D&D DM Tools pack campaign payloads v1" });

export const packEntitySchema = z.discriminatedUnion("kind", [spell, feat, equipment, weapon, armor, artifact, race, subrace, monster, background, characterClass, subclass, ruleGroup, rule, condition, scene, note, track, asset, adventure, playlist, encounter, characterSheet])
    .meta({ title: "D&D DM Tools pack entity v1" });

export const maxPackEntities = 100_000;
export const packEntitiesSchema = z.array(packEntitySchema).max(maxPackEntities);

export type PackManifest = z.infer<typeof packManifestSchema>;
export type PackEntity = z.infer<typeof packEntitySchema>;
