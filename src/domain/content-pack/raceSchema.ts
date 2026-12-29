import { z } from "zod";
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}:[a-z0-9][a-z0-9._-]{0,95}(?![\s\S])/u);
const type = z.strictObject({ name: z.string(), order: z.number().optional() });
const common = {
    type, group: type.optional(), imageId: id.optional(),
    abilities: z.array(z.strictObject({ key: z.string(), name: z.string(), shortName: z.string(), value: z.number() })),
    size: z.string(), description: z.string(),
    speed: z.array(z.strictObject({ name: z.string().optional(), value: z.number().optional(), additional: z.string().optional() })),
    skills: z.array(z.strictObject({ name: z.string(), description: z.string() })),
    additionalSections: z.array(z.strictObject({ title: z.string(), markdown: z.string() })).optional(),
};
export const raceDataSchema = z.strictObject(common);
export const subraceDataSchema = z.strictObject({ ...common, parentId: id });
export type RaceData = z.infer<typeof raceDataSchema>;
export type SubraceData = z.infer<typeof subraceDataSchema>;
