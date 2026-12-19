import { z } from "zod/v4";
import { normalizeMonsterForEditing, type FullMonster } from "src/domain/models/monster/FullMonster";
import { contentIdSchema } from "./ContentIdentity";

const text = z.string();
const number = z.number().finite();
const strings = z.array(text);
export const contentNameSchema = z.strictObject({ rus: text, eng: text });
export const contentSourceSchema = z.strictObject({ shortName: text, name: text, group: z.strictObject({ name: text, shortName: text }), homebrew: z.boolean().optional() });
const type = z.strictObject({ name: text, order: number.optional() });
const base = { name: contentNameSchema, source: contentSourceSchema.optional() };
const speed = z.strictObject({ value: number.optional(), name: text.optional(), additional: text.optional() });
const tag = z.strictObject({ name: text, description: text });
const namedValue = z.strictObject({ name: text, value: z.union([text, number]) });
const action = namedValue.extend({ entityUrl: text.optional(), weaponUrl: text.optional() });
const legendary = z.strictObject({ list: z.array(namedValue), count: number, description: text });
const price = z.strictObject({ dmg: text.nullable(), xge: text.nullable() });
const race = z.strictObject({ ...base, abilities: z.array(z.strictObject({ key: text, name: text, shortName: text, value: number })),
	type, image: text.optional(), group: type.optional(), description: text, size: text, speed: z.array(speed), skills: z.array(tag),
	additionalSections: z.array(z.strictObject({ title: text, html: text })).optional() });

const legacyArmorLink = z.strictObject({ name: text, type: text, url: text.nullable() });
const legacySpellClassLink = z.strictObject({ name: text, url: text, icon: text.optional(), class: text.optional() });
const legacyWeaponProperty = z.strictObject({ name: text, url: text, distance: text.optional(), description: text });

/** Common payloads with the legacy nested field shapes used by MCP. */
export const legacyReferencePayloadSchemas = {
	monster: z.strictObject({ ...base, type: z.union([text, type]), challengeRating: text, id: number, images: strings,
		size: z.strictObject({ rus: text, eng: text, cell: text }).optional(), experience: number.optional(), proficiencyBonus: text.optional(), alignment: text.optional(), armorClass: number.optional(),
		armors: z.array(legacyArmorLink).optional(),
		hits: z.strictObject({ average: number, formula: text.optional(), sign: text.optional(), bonus: number.optional(), text: text.optional() }).optional(), speed: z.array(speed).optional(),
		ability: z.strictObject({ str: number, dex: number, con: number, int: number, wiz: number, cha: number }).optional(),
		savingThrows: z.array(z.strictObject({ name: text, shortName: text, value: number })).optional(), skills: z.array(namedValue).optional(),
		damageVulnerabilities: strings.optional(), damageResistances: strings.optional(), damageImmunities: strings.optional(), conditionImmunities: strings.optional(),
		senses: z.strictObject({ passivePerception: text, senses: z.array(z.strictObject({ name: text, value: number })).optional() }).optional(), languages: strings.optional(), feats: z.array(namedValue).optional(),
		actions: z.array(action).optional(), bonusActions: z.array(action).optional(), reactions: z.array(action).optional(), legendary: legendary.optional(), mythic: legendary.optional(),
		lair: z.strictObject({ description: text, action: text, effect: text }).optional(), description: text.optional(), tags: z.array(tag).optional(), environment: strings.optional() }),
	spell: z.strictObject({ ...base, level: number, school: text, additionalType: text.optional(), components: z.strictObject({ v: z.boolean().optional(), s: z.boolean().optional(), m: text.optional() }),
		id: number.optional(), concentration: z.boolean().optional(), ritual: z.boolean().optional(), range: text, duration: text, time: text,
		classes: z.array(legacySpellClassLink).optional(),
		subclasses: z.array(legacySpellClassLink).optional(), description: text, upper: text.optional() }),
	weapon: z.strictObject({ ...base, type, damage: z.strictObject({ dice: text.optional(), type: text }), price: text, homebrew: z.boolean().optional(), weight: number,
		special: text.optional(), description: text.optional(), properties: z.array(legacyWeaponProperty) }),
	armor: z.strictObject({ ...base, type, armorClass: text, price: text, weight: number, description: text, disadvantage: z.boolean().optional(), requirement: number.optional(), duration: text }),
	equipment: z.strictObject({ ...base, homebrew: z.boolean().optional(), price: text.optional(), weight: number.optional(), description: text, categories: strings }),
	"magic-item": z.strictObject({ ...base, type, price, rarity: z.strictObject({ type: text, name: text, short: text }), customization: z.boolean().optional(), homebrew: z.boolean().optional(), description: text,
		detailType: z.array(legacyArmorLink).optional(), cost: price.optional(), images: strings.optional(), detailCustomization: strings.optional() }),
	background: z.strictObject({ ...base, homebrew: z.boolean().optional(), associatedUrl: text.optional(), associatedHtml: text.optional(), skills: strings, toolOwnership: text, equipments: strings, startGold: number,
		description: text, language: text.optional(), skillName: text.optional(), skillDescription: text.optional(), personalization: text.optional(),
		personalizationTables: z.array(z.strictObject({ type: text, name: text, formula: text, thead: strings, tbody: z.array(strings) })).optional() }),
	feat: z.strictObject({ ...base, requirements: text, homebrew: z.boolean().optional(), description: text }),
	race,
};

const classPayload = z.strictObject({
	...base,
	id: number.optional(),
	dice: text,
	associatedUrl: text.optional(),
	associatedHtml: text.optional(),
});

const rule = z.strictObject({
	...base,
	order: number.optional(),
	description: text.optional(),
	group: text.optional(),
	icon: text.optional(),
});

const linkedArmor = z.union([
	legacyArmorLink,
	legacyArmorLink.extend({ url: text.nullable().optional(), entityId: contentIdSchema }),
]);
const spellClassLink = z.union([
	legacySpellClassLink,
	legacySpellClassLink.extend({ url: text.optional(), entityId: contentIdSchema }),
]);
const contentAction = action.extend({
	entityId: contentIdSchema.optional(),
	weaponEntityId: contentIdSchema.optional(),
});

/** Full entity data. Identity and parent links are supplied by the enclosing record. */
export const contentPayloadSchemas = {
	...legacyReferencePayloadSchemas,
	monster: legacyReferencePayloadSchemas.monster.extend({
		id: number.optional(),
		armors: z.array(linkedArmor).optional(),
		actions: z.array(contentAction).optional(),
		bonusActions: z.array(contentAction).optional(),
		reactions: z.array(contentAction).optional(),
	}),
	spell: legacyReferencePayloadSchemas.spell.extend({
		classes: z.array(spellClassLink).optional(),
		subclasses: z.array(spellClassLink).optional(),
	}),
	weapon: legacyReferencePayloadSchemas.weapon.extend({
		properties: z.array(legacyWeaponProperty.extend({ url: text.optional() })),
	}),
	"magic-item": legacyReferencePayloadSchemas["magic-item"].extend({
		detailType: z.array(linkedArmor).optional(),
	}),
	class: classPayload,
	subclass: classPayload.extend({
		archetypeType: z.strictObject({ name: text, order: number }).optional(),
	}),
	subrace: race,
	rule,
	condition: rule,
};

/** SQL adapters can return NULL for optional fields. Keep genuinely nullable fields. */
export function normalizeReadFields(value: unknown, schema: z.ZodType): unknown {
	if (value === null && schema.isOptional() && !schema.safeParse(null).success) return undefined;
	if (schema instanceof z.ZodOptional || schema instanceof z.ZodLazy) return normalizeReadFields(value, schema.unwrap() as z.ZodType);
	if (schema instanceof z.ZodUnion && value !== null && typeof value === "object") {
		const objectSchema = schema.options.find((option) => option instanceof z.ZodObject);
		if (objectSchema) return normalizeReadFields(value, objectSchema as z.ZodType);
	}
	if (schema instanceof z.ZodArray && Array.isArray(value)) return value.map((entry) => normalizeReadFields(entry, schema.element as z.ZodType));
	if (schema instanceof z.ZodObject && value !== null && typeof value === "object" && !Array.isArray(value)) {
		return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
			const field = schema.shape[key] as z.ZodType | undefined;
			const next = field ? normalizeReadFields(child, field) : child;
			return next === undefined ? [] : [[key, next]];
		}));
	}
	return value;
}

/** Select payload fields from a SQL model and normalize nullable adapter values. */
export function normalizeContentReadObject(schema: z.ZodObject, input: object): Record<string, unknown> {
	const fields = Object.fromEntries(
		Object.entries(input).filter(([key]) => Object.prototype.hasOwnProperty.call(schema.shape, key)),
	);
	return normalizeReadFields(fields, schema) as Record<string, unknown>;
}

/** Older monster records can also contain NULL inside partially populated stat groups. */
export function normalizeReadMonster(result: Record<string, unknown>): FullMonster {
	for (const field of ["size", "hits", "ability", "senses"]) {
		const value = result[field];
		if (value && typeof value === "object" && !Array.isArray(value)) result[field] = Object.fromEntries(Object.entries(value).filter(([, child]) => child !== null));
	}
	return normalizeMonsterForEditing(result as unknown as FullMonster);
}

export function normalizeContentReadPayload(kind: keyof typeof contentPayloadSchemas, input: object): Record<string, unknown> {
	const schema = contentPayloadSchemas[kind];
	const payload = normalizeContentReadObject(schema, input);
	return kind === "monster" ? normalizeContentReadObject(schema, normalizeReadMonster(payload)) : payload;
}
