import { z } from "zod/v4";
import { contentAliasSchema } from "./ContentAlias";

export const contentEntityKindSchema = z.enum([
	"class", "subclass", "race", "subrace", "monster", "spell", "weapon", "armor",
	"equipment", "magic-item", "feat", "background", "rule", "condition",
]);

export type ContentEntityKind = z.infer<typeof contentEntityKindSchema>;

export const contentIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}(?![\s\S])/);
export const rulesetSchema = z.enum(["2014", "2024"]);
export type Ruleset = z.infer<typeof rulesetSchema>;

export const contentIdentitySchema = z.strictObject({
	entityId: contentIdSchema,
	canonicalId: contentIdSchema,
	packId: contentIdSchema,
	sourceId: contentIdSchema.nullable(),
	ruleset: rulesetSchema.nullable(),
	compatibleRulesets: z.array(rulesetSchema).max(2),
	aliases: z.array(contentAliasSchema),
	provenance: z.enum(["user", "imported", "legacy"]),
});

export type ContentIdentity = z.infer<typeof contentIdentitySchema>;
