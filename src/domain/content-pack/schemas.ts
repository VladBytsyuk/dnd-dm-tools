import { z } from "zod";

const packIdPattern = "[a-z0-9][a-z0-9._-]{0,79}";
const localIdPattern = "[a-z0-9][a-z0-9._-]{0,95}";
const endOfInput = "(?![\\s\\S])";

export const packIdSchema = z.string().regex(new RegExp(`^${packIdPattern}${endOfInput}`));
export const localIdSchema = z.string().regex(new RegExp(`^${localIdPattern}${endOfInput}`));
export const entityIdSchema = z.string().regex(new RegExp(`^${packIdPattern}:${localIdPattern}${endOfInput}`));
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

export const packEntitySchema = z.discriminatedUnion("kind", [spell, scene, note, track, asset])
    .meta({ title: "D&D DM Tools pack entity v1" });

export const maxPackEntities = 100_000;
export const packEntitiesSchema = z.array(packEntitySchema).max(maxPackEntities);

export type PackManifest = z.infer<typeof packManifestSchema>;
export type PackEntity = z.infer<typeof packEntitySchema>;
