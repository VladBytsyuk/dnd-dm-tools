import { z } from "zod";
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}:[a-z0-9][a-z0-9._-]{0,95}(?![\s\S])/);
const progression = z.strictObject({
    columns: z.array(z.strictObject({ key: z.string(), label: z.string(), prefix: z.string().optional(), suffix: z.string().optional() })),
    levels: z.array(z.strictObject({ level: z.number(), proficiencyBonus: z.number(), features: z.array(z.string()).optional(), values: z.record(z.string(), z.union([z.string(), z.number()])).optional() })),
});
const common = { dice: z.string(), content: z.string().optional(), progression: progression.optional() };
export const classDataSchema = z.strictObject(common);
export const subclassDataSchema = z.strictObject({ ...common, parentId: id, archetypeType: z.strictObject({ name: z.string(), order: z.number() }).optional() });
export type ClassData = z.infer<typeof classDataSchema>;
export type SubclassData = z.infer<typeof subclassDataSchema>;
