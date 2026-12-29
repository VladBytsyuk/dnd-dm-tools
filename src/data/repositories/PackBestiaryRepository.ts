import type { CatalogFilter } from "src/data/content-pack/rows";
import type { PackEntity } from "src/domain/content-pack/schemas";
import type { FullMonster } from "src/domain/models/monster/FullMonster";
import type { SmallMonster } from "src/domain/models/monster/SmallMonster";
import type { BestiaryFilters } from "src/domain/models/monster/BestiaryFilters";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { PackCatalogRepository } from "./PackCatalogRepository";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type Monster = Extract<PackEntity, { kind: "monster" }>;
const sourceLabel = (item: SmallMonster) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
const typeName = (item: SmallMonster) => typeof item.type === "string" ? item.type : item.type.name;

export class PackBestiaryRepository extends PackCatalogRepository<"monster", SmallMonster, FullMonster, BestiaryFilters> {
    protected readonly kind = "monster" as const;
    protected project(entity: Monster, revision?: string): FullMonster {
        const d = entity.data;
        const actions = (items: typeof d.actions) => items?.map(({ entityId, weaponId, ...item }) => ({ ...item, entityUrl: entityId, weaponUrl: weaponId }));
        return { ...d, id: 0, url: entity.entityId, origin: "pack", packRevision: revision,
            name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, source: sourceForUi(entity.source),
            armors: d.armors?.map(({ entityId, ...armor }) => ({ ...armor, url: entityId })),
            actions: actions(d.actions), bonusActions: actions(d.bonusActions), reactions: actions(d.reactions) };
    }
    protected serialize(item: FullMonster, previous?: Monster): Monster {
        const projected = previous && this.project(previous);
        const actions = (items: FullMonster["actions"]) => items?.map(({ entityUrl, weaponUrl, ...value }) => ({ ...value, entityId: entityUrl, weaponId: weaponUrl }));
        const { id: _id, url, origin: _origin, packRevision: _revision, packRuleset: _ruleset, name, source, armors, actions: actionList, bonusActions, reactions, ...data } = item;
        return { entityId: url, kind: "monster", name: {
            ru: preserve(name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        }, source: sourceFromUi(source, previous?.source), data: { ...data,
            armors: armors?.map(({ url: entityId, ...armor }) => ({ ...armor, entityId })),
            actions: actions(actionList), bonusActions: actions(bonusActions), reactions: actions(reactions) } };
    }
    protected catalogFilter(filter: BestiaryFilters | null): CatalogFilter {
        return { sourceLabels: filter?.sources, monsterTypes: filter?.types, challengeRatings: filter?.challengeRatings,
            damageImmunities: filter?.damageImmunities?.filter((v): v is string => typeof v === "string") } as CatalogFilter;
    }
    async getAllFilters(): Promise<BestiaryFilters> {
        const items = await this.list(null, null);
        return { types: [...new Set(items.map(typeName))], challengeRatings: [...new Set(items.map(item => item.challengeRating))],
            sources: sortSources([...new Set(items.map(sourceLabel))]), damageImmunities: [...new Set(items.flatMap(item => item.damageImmunities ?? []))] };
    }
    async groupItems(items: SmallMonster[]): Promise<Group<SmallMonster>[]> {
        const groups = new Map<string, SmallMonster[]>();
        for (const item of items) { const group = groups.get(item.challengeRating); if (group) group.push(item); else groups.set(item.challengeRating, [item]); }
        const cr = (value: string) => { const [n, d] = value.split("/").map(Number); return Number.isFinite(n) ? n / (d || 1) : Infinity; };
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems })).sort((a, b) => cr(a.sort) - cr(b.sort) || a.sort.localeCompare(b.sort));
    }
    createEmptyFullItem(): FullMonster {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", id: 0, source: sourceForUi(undefined), type: "", challengeRating: "", images: [] };
    }
}
