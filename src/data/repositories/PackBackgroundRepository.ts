import type { CatalogFilter } from "src/data/content-pack/rows";
import type { PackEntity } from "src/domain/content-pack/schemas";
import type { FullBackground } from "src/domain/models/background/FullBackground";
import type { SmallBackground } from "src/domain/models/background/SmallBackground";
import type { BackgroundsFilters } from "src/domain/models/background/BackgroundsFilters";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { PackCatalogRepository } from "./PackCatalogRepository";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type Entry = Extract<PackEntity, { kind: "background" }>;
const label = (item: SmallBackground) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
export class PackBackgroundRepository extends PackCatalogRepository<"background", SmallBackground, FullBackground, BackgroundsFilters> {
    protected readonly kind = "background" as const;
    protected project(entity: Entry, revision?: string): FullBackground {
        const { associatedMarkdown, ...data } = entity.data;
        return { name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId, origin: "pack", packRevision: revision,
            source: sourceForUi(entity.source), ...data, associatedHtml: associatedMarkdown };
    }
    protected serialize(item: FullBackground, previous?: Entry): Entry {
        const original = previous && this.project(previous);
        return { entityId: item.url, kind: "background", name: {
            ru: preserve(item.name.rus, original?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, original?.name.eng ?? "", previous?.name.en) || undefined,
        }, source: sourceFromUi(item.source, previous?.source), data: {
            skills: item.skills, equipments: item.equipments, toolOwnership: item.toolOwnership, startGold: item.startGold,
            description: item.description, homebrew: item.homebrew, language: item.language, skillName: item.skillName,
            skillDescription: item.skillDescription, personalization: item.personalization, associatedMarkdown: item.associatedHtml,
            personalizationTables: item.personalizationTables,
        } };
    }
    protected catalogFilter(filter: BackgroundsFilters | null): CatalogFilter { return { sourceLabels: filter?.sources }; }
    async getAllFilters(): Promise<BackgroundsFilters> { return { sources: sortSources([...new Set((await this.list(null, null)).map(label))]) }; }
    async groupItems(items: SmallBackground[]): Promise<Group<SmallBackground>[]> {
        const groups = new Map<string, SmallBackground[]>();
        for (const item of items) { const key = item.source.name; const group = groups.get(key); if (group) group.push(item); else groups.set(key, [item]); }
        const order = sortSources([...new Set(items.map(label))]);
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems })).sort((a, b) => order.indexOf(label(a.smallItems[0])) - order.indexOf(label(b.smallItems[0])));
    }
    createEmptyFullItem(): FullBackground { return { name: { rus: "", eng: "" }, url: "", origin: "pack", source: sourceForUi(undefined), skills: [], equipments: [], toolOwnership: "", startGold: 0, description: "" }; }
}
