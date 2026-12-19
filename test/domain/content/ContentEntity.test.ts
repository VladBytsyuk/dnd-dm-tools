import { describe, expect, it } from "vitest";
import { mcpEntityTemplates } from "src/data/mcp/McpEntitySchemas";
import { ContentCatalog } from "src/domain/content/ContentCatalog";
import {
	contentEntityKindSchema, contentEntitySchema, projectSmallContentEntity, smallContentEntitySchema,
	type ContentEntityKind,
} from "src/domain/content/ContentEntity";

const name = { rus: "Огненный шар", eng: "Fireball" };
const identity = {
	entityId: "fireball-2014",
	canonicalId: "spell:fireball",
	packId: "rules-2014",
	sourceId: "phb-2014",
	ruleset: "2014",
	compatibleRulesets: ["2024"],
	aliases: [
		{ type: "ttg-url", value: "/spells/fireball", legacy: true },
		{ type: "internal-link", value: "dnd:/spells/fireball", legacy: true },
	],
	provenance: "imported",
} as const;

const spell = {
	...identity,
	kind: "spell",
	data: { name, level: 3, school: "Воплощение", components: {}, range: "150 футов", time: "Действие", duration: "Мгновенная", description: "Правила 2014" },
};

const spell2024 = {
	...spell,
	entityId: "fireball-2024",
	ruleset: "2024",
	packId: "rules-2024",
	sourceId: "phb-2024",
	compatibleRulesets: [],
	aliases: identity.aliases.map(({ type, value }) => ({ type, value })),
	data: { ...spell.data, description: "Правила 2024" },
};

const oldLink = { type: "internal-link", value: "dnd:/spells/fireball" } as const;

const examples = {
	class: { data: { name, dice: "к8" } },
	subclass: { parentEntityId: "parent-class", data: { name, dice: "к8" } },
	race: { legacy: mcpEntityTemplates.races },
	subrace: { parentEntityId: "parent-race", legacy: mcpEntityTemplates.races },
	monster: { legacy: mcpEntityTemplates.bestiary },
	spell: { legacy: mcpEntityTemplates.spellbook },
	weapon: { legacy: mcpEntityTemplates.arsenal },
	armor: { legacy: mcpEntityTemplates.armory },
	equipment: { legacy: mcpEntityTemplates.equipment },
	"magic-item": { legacy: mcpEntityTemplates.artifactory },
	feat: { legacy: mcpEntityTemplates.feats },
	background: { legacy: mcpEntityTemplates.backgrounds },
	rule: { data: { name, description: "Правило" } },
	condition: { data: { name, description: "Состояние" } },
} satisfies Record<ContentEntityKind, { legacy?: object; data?: object; parentEntityId?: string }>;

describe("content entity schemas", () => {
	it.each(contentEntityKindSchema.options)("validates and projects %s", (kind) => {
		const example: { legacy?: object; data?: object; parentEntityId?: string } = examples[kind];
		const legacy: { url?: string } = example.legacy ?? {};
		const { url: _legacyUrl, ...legacyData } = legacy;
		const full = contentEntitySchema.parse({
			...identity,
			kind,
			parentEntityId: example.parentEntityId,
			data: example.data ?? legacyData,
		});
		const small = projectSmallContentEntity(full);

		expect(smallContentEntitySchema.parse(small)).toEqual(small);
		expect(small).toMatchObject(identity);
		expect(small.data).not.toHaveProperty("url");
		expect(small.data).not.toHaveProperty("description");
		expect(small.parentEntityId).toBe(example.parentEntityId);
	});

	it("validates edition, provenance, and parent metadata", () => {
		expect(contentEntitySchema.safeParse({ ...spell, ruleset: "2000" }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, compatibleRulesets: ["5e"] }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, sourceId: null }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, ruleset: null }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, provenance: "legacy", sourceId: null, ruleset: null }).success).toBe(true);
		expect(contentEntitySchema.safeParse({ ...spell, provenance: "user", sourceId: null, ruleset: null }).success).toBe(true);
		expect(contentEntitySchema.safeParse({ ...spell, kind: "subclass", data: { name, dice: "к8" } }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, entityId: "url/path" }).success).toBe(false);
		expect(contentEntitySchema.safeParse({ ...spell, data: { ...spell.data, url: "/spells/fireball" } }).success).toBe(false);
	});
});

describe("content catalog", () => {
	it("keeps 2014 and 2024 variants with different IDs and a shared canonical ID", () => {
		const catalog = new ContentCatalog();
		catalog.add(spell2024);
		catalog.add(spell);

		expect(catalog.getById(spell.entityId)).toMatchObject({ ruleset: "2014", data: { description: "Правила 2014" } });
		expect(catalog.getById(spell2024.entityId)).toMatchObject({ ruleset: "2024", data: { description: "Правила 2024" } });
		expect(catalog.getVariants(identity.canonicalId).map(({ entityId }) => entityId).sort()).toEqual([
			spell.entityId, spell2024.entityId,
		]);
		expect(catalog.resolveAlias(oldLink)).toMatchObject({ status: "found", entity: { entityId: spell.entityId } });
		expect(catalog.resolveAlias(oldLink, "2024")).toMatchObject({ status: "found", entity: { entityId: spell2024.entityId } });
		expect(catalog.resolveAlias({ type: "ttg-url", value: "https://new.ttg.club/spells/fireball/" })).toMatchObject({
			status: "found", entity: { entityId: spell.entityId },
		});
	});

	it("rejects duplicate IDs across editions and kinds without registering the failed record", () => {
		const catalog = new ContentCatalog();
		catalog.add(spell);

		expect(() => catalog.add({ ...spell2024, entityId: spell.entityId })).toThrow(/Duplicate entityId/);
		expect(() => catalog.add({ ...identity, kind: "rule", data: { name } })).toThrow(/Duplicate entityId/);
		expect(catalog.getVariants(identity.canonicalId)).toHaveLength(1);
		expect(catalog.resolveAlias(oldLink, "2024")).toEqual({ status: "missing" });
	});

	it("reports ambiguity without a unique legacy target and keeps alias namespaces distinct", () => {
		const catalog = new ContentCatalog();
		catalog.add(spell2024);
		catalog.add({ ...spell, aliases: [{ type: "internal-link", value: "/spells/fireball" }] });

		expect(catalog.resolveAlias(oldLink)).toEqual({ status: "ambiguous", entityIds: [spell.entityId, spell2024.entityId] });
		expect(catalog.resolveAlias({ type: "ttg-url", value: "/spells/fireball" })).toMatchObject({
			status: "found", entity: { entityId: spell2024.entityId },
		});
		expect(catalog.resolveAlias({ type: "ttg-url", value: "https://example.com/spells/fireball" })).toEqual({ status: "missing" });
	});

	it("keeps explicit fragment aliases distinct and deduplicates equivalent aliases for one entity", () => {
		const catalog = new ContentCatalog();
		const type = "ttg-url";
		catalog.add({
			...spell,
			aliases: [
				{ type, value: "/classes/wizard#evocation" },
				{ type, value: "https://ttg.club/classes/wizard/#evocation" },
			],
		});

		expect(catalog.resolveAlias({ type, value: "https://www.ttg.club/classes/wizard#evocation" })).toMatchObject({ status: "found" });
		expect(catalog.resolveAlias({ type, value: "/classes/wizard#illusion" })).toEqual({ status: "missing" });
	});
});
