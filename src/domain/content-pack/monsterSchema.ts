import { z } from "zod";

// Keep references independent of the envelope to avoid a schema import cycle.
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}:[a-z0-9][a-z0-9._-]{0,95}(?![\s\S])/);
const textOrNumber = z.union([z.string(), z.number()]);
const namedValue = z.strictObject({ name: z.string(), value: textOrNumber });
const action = z.strictObject({ name: z.string(), value: textOrNumber, entityId: id.optional(), weaponId: id.optional() });
const legendary = z.strictObject({ list: z.array(namedValue), count: z.number(), description: z.string() });

/** Payload corresponding to FullMonster; former URLs are full entity IDs. */
export const monsterDataSchema = z.strictObject({
    type: z.union([z.string(), z.strictObject({ name: z.string(), order: z.number().optional() })]),
    challengeRating: z.string(),
    size: z.strictObject({ rus: z.string(), eng: z.string(), cell: z.string() }).optional(),
    experience: z.number().optional(), proficiencyBonus: z.string().optional(), alignment: z.string().optional(), armorClass: z.number().optional(),
    armors: z.array(z.strictObject({ name: z.string(), type: z.string(), entityId: id.nullable() })).optional(),
    hits: z.strictObject({ average: z.number(), formula: z.string().optional(), sign: z.string().optional(), bonus: z.number().optional(), text: z.string().optional() }).optional(),
    speed: z.array(z.strictObject({ value: z.number().optional(), name: z.string().optional(), additional: z.string().optional() })).optional(),
    ability: z.strictObject({ str: z.number(), dex: z.number(), con: z.number(), int: z.number(), wiz: z.number(), cha: z.number() }).optional(),
    savingThrows: z.array(z.strictObject({ name: z.string(), shortName: z.string(), value: z.number() })).optional(),
    skills: z.array(namedValue).optional(), damageVulnerabilities: z.array(z.string()).optional(), damageResistances: z.array(z.string()).optional(),
    damageImmunities: z.array(z.string()).optional(), conditionImmunities: z.array(z.string()).optional(),
    senses: z.strictObject({ passivePerception: z.string(), senses: z.array(z.strictObject({ name: z.string(), value: z.number() })).optional() }).optional(),
    languages: z.array(z.string()).optional(), feats: z.array(namedValue).optional(), actions: z.array(action).optional(),
    bonusActions: z.array(action).optional(), reactions: z.array(action).optional(), legendary: legendary.optional(), mythic: legendary.optional(),
    lair: z.strictObject({ description: z.string(), action: z.string(), effect: z.string() }).optional(), description: z.string().optional(),
    tags: z.array(z.strictObject({ name: z.string(), description: z.string() })).optional(), environment: z.array(z.string()).optional(), images: z.array(id),
});
export type MonsterData = z.infer<typeof monsterDataSchema>;
