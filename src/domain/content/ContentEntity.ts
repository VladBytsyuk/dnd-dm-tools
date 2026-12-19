import { z } from "zod/v4";
import { contentIdentitySchema, contentIdSchema, rulesetSchema, type ContentEntityKind } from "./ContentIdentity";
import { contentPayloadSchemas } from "./ContentPayloadSchemas";

export { contentEntityKindSchema, contentIdSchema, contentIdentitySchema, rulesetSchema } from "./ContentIdentity";
export type { ContentEntityKind, ContentIdentity, Ruleset } from "./ContentIdentity";

const summary = { name: true, source: true } as const;

export const smallContentPayloadSchemas = {
	class: contentPayloadSchemas.class.pick({ ...summary, dice: true }),
	subclass: contentPayloadSchemas.subclass.pick({ ...summary, dice: true }),
	race: contentPayloadSchemas.race.pick({ ...summary, abilities: true, type: true, image: true, group: true }),
	subrace: contentPayloadSchemas.subrace.pick({ ...summary, abilities: true, type: true, image: true, group: true }),
	monster: contentPayloadSchemas.monster.pick({ ...summary, type: true, challengeRating: true }),
	spell: contentPayloadSchemas.spell.pick({
		...summary, level: true, school: true, additionalType: true, components: true, id: true,
		concentration: true, ritual: true,
	}).extend({
		components: contentPayloadSchemas.spell.shape.components.extend({
			m: z.union([z.string(), z.boolean()]).optional().describe("Material detail or a presence flag from a list record."),
		}),
	}),
	weapon: contentPayloadSchemas.weapon.pick({ ...summary, type: true, damage: true, price: true, homebrew: true }),
	armor: contentPayloadSchemas.armor.pick({ ...summary, type: true, armorClass: true, price: true, weight: true })
		.partial({ weight: true }),
	equipment: contentPayloadSchemas.equipment.pick({ ...summary, homebrew: true }),
	"magic-item": contentPayloadSchemas["magic-item"].pick({
		...summary, type: true, price: true, rarity: true, customization: true, homebrew: true,
	}),
	feat: contentPayloadSchemas.feat.pick({ ...summary, requirements: true, homebrew: true }),
	background: contentPayloadSchemas.background.pick({ ...summary, homebrew: true }),
	rule: contentPayloadSchemas.rule.pick({ ...summary, order: true, group: true, icon: true }),
	condition: contentPayloadSchemas.condition.pick({ ...summary, order: true, group: true, icon: true }),
} satisfies Record<ContentEntityKind, z.ZodType>;

function entityVariant<K extends ContentEntityKind, T extends z.ZodType>(kind: K, data: T) {
	return contentIdentitySchema.extend({
		kind: z.literal(kind),
		parentEntityId: kind === "subclass" || kind === "subrace" ? contentIdSchema : contentIdSchema.optional(),
		data,
	});
}

function entitySchema<T extends Record<ContentEntityKind, z.ZodType>>(payloads: T) {
	const variant = <K extends ContentEntityKind>(kind: K) => entityVariant(kind, payloads[kind]);
	const variants = z.discriminatedUnion("kind", [
		variant("class"), variant("subclass"), variant("race"), variant("subrace"),
		variant("monster"), variant("spell"), variant("weapon"), variant("armor"),
		variant("equipment"), variant("magic-item"), variant("feat"), variant("background"),
		variant("rule"), variant("condition"),
	]);

	return variants.and(z.discriminatedUnion("provenance", [
		z.object({ provenance: z.enum(["user", "legacy"]) }),
		z.object({ provenance: z.literal("imported"), sourceId: contentIdSchema, ruleset: rulesetSchema }),
	]));
}

export const contentEntitySchema = entitySchema(contentPayloadSchemas);
export const smallContentEntitySchema = entitySchema(smallContentPayloadSchemas);
export type ContentEntity = z.infer<typeof contentEntitySchema>;
export type SmallContentEntity = z.infer<typeof smallContentEntitySchema>;

export function projectSmallContentEntity(entity: ContentEntity): SmallContentEntity {
	const data = smallContentPayloadSchemas[entity.kind].strip().parse(entity.data);
	return smallContentEntitySchema.parse({ ...entity, data });
}
