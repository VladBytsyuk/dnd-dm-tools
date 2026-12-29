import { z } from "zod";

export const backgroundDataSchema = z.strictObject({
    skills: z.array(z.string()), equipments: z.array(z.string()), toolOwnership: z.string(),
    startGold: z.number(), description: z.string(), homebrew: z.boolean().optional(),
    language: z.string().optional(), skillName: z.string().optional(), skillDescription: z.string().optional(),
    personalization: z.string().optional(), associatedMarkdown: z.string().optional(),
    personalizationTables: z.array(z.strictObject({ type: z.string(), name: z.string(), formula: z.string(),
        thead: z.array(z.string()), tbody: z.array(z.array(z.string())) })).optional(),
});
export type BackgroundData = z.infer<typeof backgroundDataSchema>;
