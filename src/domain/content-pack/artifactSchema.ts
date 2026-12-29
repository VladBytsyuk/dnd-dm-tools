import { z } from "zod";
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}:[a-z0-9][a-z0-9._-]{0,95}(?![\s\S])/);
const price = z.strictObject({ dmg: z.string().nullable(), xge: z.string().nullable() });
export const artifactDataSchema = z.strictObject({
    type: z.strictObject({ name: z.string(), order: z.number().optional() }),
    price, rarity: z.strictObject({ type: z.string(), name: z.string(), short: z.string() }),
    customization: z.boolean().optional(), homebrew: z.boolean().optional(), description: z.string(),
    detailType: z.array(z.strictObject({ name: z.string(), type: z.string(), entityId: id.nullable() })).optional(),
    cost: price.optional(), images: z.array(id).optional(), detailCustomization: z.array(z.string()).optional(),
});
export type ArtifactData = z.infer<typeof artifactDataSchema>;
