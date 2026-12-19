import type DB from "src/data/database/DB";
import { smallItemProjectors } from "src/data/projectors/smallItemProjectors";
import { contentAliasPath } from "src/domain/content/ContentAlias";
import { contentEntitySchema, contentIdSchema, smallContentEntitySchema, smallContentPayloadSchemas, type ContentEntityKind } from "src/domain/content/ContentEntity";
import { normalizeContentReadObject, normalizeContentReadPayload } from "src/domain/content/ContentPayloadSchemas";
import type { SmallClass } from "src/domain/models/class/SmallClass";
import type { BaseItem } from "src/domain/models/common/BaseItem";
import type { EntityKind } from "src/domain/models/common/EntityOrigin";
import type { Source } from "src/domain/models/common/Source";
import type { DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
import type { LegacyIdentityMap } from "./LegacyIdentityMap";

type LegacyRow = BaseItem & { source: Source };
type UrlReader<T> = { readItemByUrl(url: string): Promise<T | null> };
type LegacyReference = { kind: ContentEntityKind; url: string };

function contentTables<TSmall extends LegacyRow, TFull extends TSmall>(
	originKind: EntityKind,
	small: UrlReader<TSmall>,
	full: UrlReader<TFull>,
	projector: { project(item: TFull): TSmall },
) {
	return {
		originKind,
		readFull: (url: string) => full.readItemByUrl(url),
		async readSmall(url: string): Promise<TSmall | null> {
			const item = await small.readItemByUrl(url);
			if (item) return item;
			const fullItem = await full.readItemByUrl(url);
			return fullItem ? projector.project(fullItem) : null;
		},
	};
}

function isCondition(row: DmScreenItem): boolean {
	return row.parentUrl === "/screens/conditions_and_disease"
		&& (row.group === "Состояния" || row.group === "Прочие состояния");
}

/** Read cached content by its old link without performing a TTG request or a SQL write. */
export function createLegacyContentReader(database: DB, identities: Pick<LegacyIdentityMap, "getOrCreate">) {
	const classes = contentTables("classes", database.smallClassDao, database.fullClassDao, smallItemProjectors.class);
	const races = contentTables("races", database.smallRaceDao, database.fullRaceDao, smallItemProjectors.race);
	const readScreen = (url: string) => database.dmScreenGroupDao.readItemByUrl(url);
	const screens = { originKind: "dm-screen", readSmall: readScreen, readFull: readScreen } as const;
	const tables = {
		class: classes,
		subclass: classes,
		race: races,
		subrace: races,
		monster: contentTables("bestiary", database.smallMonsterDao, database.fullMonsterDao, smallItemProjectors.monster),
		spell: contentTables("spellbook", database.smallSpellDao, database.fullSpellDao, smallItemProjectors.spell),
		weapon: contentTables("arsenal", database.smallWeaponDao, database.fullWeaponDao, smallItemProjectors.weapon),
		armor: contentTables("armory", database.smallArmorDao, database.fullArmorDao, smallItemProjectors.armor),
		equipment: contentTables("equipment", database.smallItemDao, database.fullItemDao, smallItemProjectors.item),
		"magic-item": contentTables("artifactory", database.smallArtifactDao, database.fullArtifactDao, smallItemProjectors.artifact),
		feat: contentTables("feats", database.smallFeatDao, database.fullFeatDao, smallItemProjectors.feat),
		background: contentTables("backgrounds", database.smallBackgroundDao, database.fullBackgroundDao, smallItemProjectors.background),
		rule: screens,
		condition: screens,
	} satisfies Record<ContentEntityKind, { originKind: EntityKind; readSmall: UrlReader<LegacyRow>["readItemByUrl"]; readFull: UrlReader<LegacyRow>["readItemByUrl"] }>;

	async function findRaceParent(url: string): Promise<string | null> {
		return await database.fullRaceDao.readParentUrl(url) ?? await database.smallRaceDao.readParentUrl(url);
	}

	/** Undefined is a kind mismatch. Null is a valid row without a parent. */
	async function resolveParent(kind: ContentEntityKind, row: LegacyRow): Promise<LegacyReference | null | undefined> {
		switch (kind) {
			case "class":
			case "subclass": {
				const { isArchetype, parentClassUrl } = row as SmallClass;
				if (kind === "class") return isArchetype ? undefined : null;
				return isArchetype && parentClassUrl ? { kind: "class", url: parentClassUrl } : undefined;
			}
			case "race":
			case "subrace": {
				const parentUrl = await findRaceParent(row.url);
				if (kind === "race") return parentUrl ? undefined : null;
				if (!parentUrl) return undefined;
				return { kind: await findRaceParent(parentUrl) ? "subrace" : "race", url: parentUrl };
			}
			case "rule":
			case "condition": {
				const screen = row as DmScreenItem;
				if (isCondition(screen) !== (kind === "condition")) return undefined;
				if (!screen.parentUrl) return null;
				const parent = await readScreen(screen.parentUrl);
				return parent ? { kind: isCondition(parent) ? "condition" : "rule", url: parent.url } : null;
			}
			default:
				return null;
		}
	}

	async function readLegacy(kind: ContentEntityKind, reference: string, mode: "readSmall" | "readFull") {
		await database.whenIdle();
		const table = tables[kind];
		const aliasType = reference.startsWith("dnd:") ? "internal-link" : "ttg-url";
		const path = contentAliasPath({ type: aliasType, value: reference });
		const keys = new Set([reference]);
		if (path) {
			keys.add(path);
			keys.add(path.replace(/([?#]|$)/, "/$1"));
		}
		let row: LegacyRow | null = null;
		for (const key of keys) {
			row = await table[mode](key);
			if (row) break;
		}
		if (!row) return null;

		const parent = await resolveParent(kind, row);
		if (parent === undefined) return null;
		const origin = await database.entityOriginDao.get(table.originKind, row.url);
		if (origin === "manual" && aliasType === "ttg-url" && path && !reference.startsWith("/")) return null;
		const provenance = origin === "manual" ? "user" : "legacy";
		const ttgAlias = { type: "ttg-url", value: row.url, legacy: true } as const;
		const aliases: { type: "ttg-url" | "internal-link"; value: string; legacy: true }[] = [];
		const ttgPath = contentAliasPath(ttgAlias);
		if (ttgPath && origin === "remote") aliases.push(ttgAlias);
		const internalPath = contentAliasPath({ type: "internal-link", value: row.url }) ?? ttgPath;
		if (internalPath) aliases.push({ type: "internal-link", value: `dnd:${internalPath}`, legacy: true });

		const identity = await identities.getOrCreate(kind, row.url);
		const parentEntityId = parent ? (await identities.getOrCreate(parent.kind, parent.url)).entityId : undefined;
		const sourceId = contentIdSchema.safeParse(row.source.shortName?.trim());
		return {
			row,
			metadata: {
				...identity,
				kind,
				packId: provenance,
				sourceId: sourceId.success ? sourceId.data : null,
				ruleset: null,
				compatibleRulesets: [],
				aliases,
				provenance,
				parentEntityId,
			},
		};
	}

	return {
		async readSmall(kind: ContentEntityKind, reference: string) {
			const legacy = await readLegacy(kind, reference, "readSmall");
			if (!legacy) return null;
			const data = normalizeContentReadObject(smallContentPayloadSchemas[kind], legacy.row);
			if (kind === "spell") {
				// The Small SQLite table stores material presence as an integer flag.
				const components = data.components as { m?: unknown } | undefined;
				if (typeof components?.m === "number") components.m = Boolean(components.m);
			}
			return smallContentEntitySchema.parse({
				...legacy.metadata,
				data,
			});
		},
		async readFull(kind: ContentEntityKind, reference: string) {
			const legacy = await readLegacy(kind, reference, "readFull");
			if (!legacy) return null;
			return contentEntitySchema.parse({ ...legacy.metadata, data: normalizeContentReadPayload(kind, legacy.row) });
		},
	};
}
