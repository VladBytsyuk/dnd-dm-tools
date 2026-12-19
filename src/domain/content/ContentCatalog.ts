import { normalizeContentAlias, type ContentAlias } from "./ContentAlias";
import { contentEntitySchema, type ContentEntity, type Ruleset } from "./ContentEntity";

type AliasLookup = Pick<ContentAlias, "type" | "value">;

export type ContentAliasResolution =
	| { status: "found"; entity: ContentEntity }
	| { status: "missing" }
	| { status: "ambiguous"; entityIds: string[] };

export class ContentCatalog {
	private readonly entities = new Map<string, ContentEntity>();
	private readonly variants = new Map<string, ContentEntity[]>();
	private readonly aliases = new Map<string, Map<ContentEntity, boolean>>();

	add(input: unknown): void {
		const entity = contentEntitySchema.parse(input);
		if (this.entities.has(entity.entityId)) {
			throw new Error(`Duplicate entityId: ${entity.entityId}`);
		}

		this.entities.set(entity.entityId, entity);
		const variants = this.variants.get(entity.canonicalId) ?? [];
		variants.push(entity);
		this.variants.set(entity.canonicalId, variants);

		for (const alias of entity.aliases) {
			const key = normalizeContentAlias(alias);
			if (!key) continue;
			const targets = this.aliases.get(key) ?? new Map<ContentEntity, boolean>();
			targets.set(entity, targets.get(entity) === true || alias.legacy === true);
			this.aliases.set(key, targets);
		}
	}

	getById(entityId: string): ContentEntity | undefined {
		const entity = this.entities.get(entityId);
		return entity && structuredClone(entity);
	}

	getVariants(canonicalId: string): ContentEntity[] {
		return structuredClone(this.variants.get(canonicalId) ?? []);
	}

	resolveAlias(alias: AliasLookup, ruleset?: Ruleset): ContentAliasResolution {
		const key = normalizeContentAlias(alias);
		const targets = key ? this.aliases.get(key) : undefined;
		if (!targets) return { status: "missing" };

		let candidates = [...targets.keys()];
		if (ruleset) {
			candidates = candidates.filter((entity) => entity.ruleset === ruleset);
		} else {
			const legacyTargets = candidates.filter((entity) => targets.get(entity));
			if (legacyTargets.length > 0) candidates = legacyTargets;
		}

		if (candidates.length === 0) return { status: "missing" };
		if (candidates.length === 1) return { status: "found", entity: structuredClone(candidates[0]) };
		return { status: "ambiguous", entityIds: candidates.map((entity) => entity.entityId).sort() };
	}
}
