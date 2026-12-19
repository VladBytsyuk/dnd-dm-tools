import { readFileSync } from "node:fs";
import type { App } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLegacyContentReader } from "src/data/content/LegacyContentReader";
import DB from "src/data/database/DB";
import type { ContentEntityKind } from "src/domain/content/ContentEntity";
import { mockManifest } from "../../__mocks__/data";
import { fullArmorRingMail } from "../../__mocks__/domain/models/armor/full_armor_items";
import { fullArtifactAmulet } from "../../__mocks__/domain/models/artifact/full_artifact_items";
import { fullBackgroundGolgariAgent } from "../../__mocks__/domain/models/background/full_background_items";
import { fullArchetypeValor, fullClassBard } from "../../__mocks__/domain/models/class/full_class_items";
import { fullFeat1 } from "../../__mocks__/domain/models/feat/full_feat_items";
import { fullItemAbacus } from "../../__mocks__/domain/models/items/full_items_items";
import { fullMonsterTiamat } from "../../__mocks__/domain/models/monster/full_monster_items";
import { fullRace1, fullRace1Subrace } from "../../__mocks__/domain/models/race/full_race_items";
import { fullSpellFireball } from "../../__mocks__/domain/models/spell/full_spell_items";
import { smallSpellFireball } from "../../__mocks__/domain/models/spell/small_spell_items";
import { fullWeaponHalberd } from "../../__mocks__/domain/models/weapon/full_weapon_items";

const wasm = readFileSync("node_modules/sql.js/dist/sql-wasm.wasm");

describe("Legacy SQLite content reader", () => {
	let database: DB;
	let reader: ReturnType<typeof createLegacyContentReader>;
	const writeBinary = vi.fn(async () => undefined);

	beforeEach(async () => {
		const adapter = {
			exists: async () => false,
			readBinary: async () => wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
			writeBinary,
		};
		database = new DB({ vault: { configDir: ".obsidian", adapter } } as unknown as App, mockManifest);
		vi.spyOn(database as unknown as { createSeedOrchestrator(): { seedAll(): Promise<void> } }, "createSeedOrchestrator")
			.mockReturnValue({ seedAll: async () => undefined });
		await database.initialize();
		writeBinary.mockClear();
		const known = new Map<string, { entityId: string; canonicalId: string }>();
		reader = createLegacyContentReader(database, {
			async getOrCreate(kind: ContentEntityKind, url: string) {
				const key = JSON.stringify([kind, url]);
				const existing = known.get(key);
				if (existing) return existing;
				const identity = { entityId: `legacy-${known.size}`, canonicalId: `canonical-${known.size}` };
				known.set(key, identity);
				return identity;
			},
		});
	});

	afterEach(async () => {
		await database.dispose();
	});

	it("reads Small and Full from original SQL tables with the same identity through both legacy links", async () => {
		await database.smallSpellDao.createItem(smallSpellFireball);
		await database.fullSpellDao.createItem(fullSpellFireball);
		const small = await reader.readSmall("spell", "dnd:/spells/fireball");
		const full = await reader.readFull("spell", "https://ttg.club/spells/fireball");
		expect(small).toMatchObject({ kind: "spell", data: { name: smallSpellFireball.name, level: 3, components: { m: true } } });
		expect(full).toMatchObject({
			entityId: small?.entityId,
			canonicalId: small?.canonicalId,
			sourceId: "PHB",
			ruleset: null,
			provenance: "legacy",
			aliases: [
				{ type: "ttg-url", value: "/spells/fireball", legacy: true },
				{ type: "internal-link", value: "dnd:/spells/fireball", legacy: true },
			],
			data: { description: fullSpellFireball.description, components: { m: fullSpellFireball.components.m } },
		});
		expect(full?.data).not.toHaveProperty("url");
		expect(await reader.readFull("spell", "https://example.com/spells/fireball")).toBeNull();
		expect(writeBinary).not.toHaveBeenCalled();
	});

	it("uses the existing projector for Full-only rows and preserves manually entered provenance", async () => {
		const manual = {
			...fullSpellFireball,
			url: "/spells/manual-fireball/",
			source: { ...fullSpellFireball.source, shortName: "Мой сборник" },
		};
		await database.fullSpellDao.createItem(manual);
		await database.entityOriginDao.markManual("spellbook", manual.url);

		const small = await reader.readSmall("spell", manual.url);
		expect(small).toMatchObject({
			packId: "user",
			sourceId: null,
			provenance: "user",
			aliases: [{ type: "internal-link", value: "dnd:/spells/manual-fireball", legacy: true }],
			data: { name: manual.name, source: { shortName: manual.source.shortName }, level: manual.level },
		});
		expect((await reader.readFull("spell", "dnd:/spells/manual-fireball"))?.entityId).toBe(small?.entityId);
		expect(await reader.readFull("spell", `https://ttg.club${manual.url}`)).toBeNull();
	});

	it("resolves subclass and Small-only subrace parents by their own entity IDs", async () => {
		const toSeedRace = (race: typeof fullRace1) => ({
			...race,
			abilities: race.abilities.map((ability) => ({ ...ability, name: ability.shortName })),
		});
		await database.smallRaceDao.createItem(toSeedRace(fullRace1));
		await database.smallRaceDao.createItemWithParent(toSeedRace(fullRace1Subrace), fullRace1.url);
		await database.fullClassDao.createItem(fullClassBard);
		await database.fullClassDao.createItem(fullArchetypeValor);

		const race = await reader.readSmall("race", fullRace1.url);
		const subrace = await reader.readSmall("subrace", fullRace1Subrace.url);
		const baseClass = await reader.readFull("class", fullClassBard.url);
		const subclass = await reader.readFull("subclass", fullArchetypeValor.url);
		expect(race?.entityId).toBeTruthy();
		expect(subrace?.parentEntityId).toBe(race?.entityId);
		expect(baseClass?.entityId).toBeTruthy();
		expect(subclass?.parentEntityId).toBe(baseClass?.entityId);
		expect(await reader.readFull("subrace", fullRace1Subrace.url)).toBeNull();
		expect(await reader.readSmall("race", fullRace1Subrace.url)).toBeNull();
		expect(await reader.readFull("class", fullArchetypeValor.url)).toBeNull();
	});

	it("distinguishes DM Screen conditions from rules in the same table", async () => {
		const rule = {
			name: { rus: "Состояния и болезни", eng: "Conditions and diseases" },
			url: "/screens/conditions_and_disease",
			order: 82,
			source: fullSpellFireball.source,
			group: "Состояния",
		};
		const condition = {
			...rule,
			name: { rus: "Очарованный", eng: "Charmed" },
			url: "/screens/charmed",
			parentUrl: rule.url,
		};
		await database.dmScreenGroupDao.createItem(rule);
		await database.dmScreenGroupDao.createItem(condition);

		const parent = await reader.readFull("rule", rule.url);
		expect(parent).toMatchObject({ kind: "rule", data: { name: rule.name } });
		expect(await reader.readFull("condition", "dnd:/screens/charmed")).toMatchObject({
			kind: "condition", parentEntityId: parent?.entityId, data: { name: condition.name },
		});
		expect(await reader.readSmall("rule", condition.url)).toBeNull();
		expect(await reader.readSmall("condition", rule.url)).toBeNull();
	});

	it("reads Full records from the remaining legacy reference tables", async () => {
		await database.fullArmorDao.createItem(fullArmorRingMail);
		await database.fullArtifactDao.createItem(fullArtifactAmulet);
		await database.fullBackgroundDao.createItem(fullBackgroundGolgariAgent);
		await database.fullFeatDao.createItem(fullFeat1);
		await database.fullItemDao.createItem(fullItemAbacus);
		await database.fullMonsterDao.createItem(fullMonsterTiamat);
		await database.fullWeaponDao.createItem(fullWeaponHalberd);

		for (const [kind, row] of [
			["armor", fullArmorRingMail], ["magic-item", fullArtifactAmulet],
			["background", fullBackgroundGolgariAgent], ["feat", fullFeat1],
			["equipment", fullItemAbacus], ["monster", fullMonsterTiamat], ["weapon", fullWeaponHalberd],
		] as const) {
			const full = await reader.readFull(kind, row.url);
			const small = await reader.readSmall(kind, row.url);
			expect(full).toMatchObject({ kind, data: { name: row.name } });
			expect(small?.entityId).toBe(full?.entityId);
		}
	});
});
