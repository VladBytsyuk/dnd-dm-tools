import type { CatalogFilter } from "src/data/content-pack/rows";
import type { PackEntity } from "src/domain/content-pack/schemas";
import type { ArmoryFilters } from "src/domain/models/armor/ArmoryFilters";
import type { FullArmor } from "src/domain/models/armor/FullArmor";
import type { SmallArmor } from "src/domain/models/armor/SmallArmor";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { PackCatalogRepository } from "./PackCatalogRepository";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackArmor = Extract<PackEntity, { kind: "armor" }>;
const sourceLabel = (item: SmallArmor) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");

export class PackArmorRepository extends PackCatalogRepository<"armor", SmallArmor, FullArmor, ArmoryFilters> {
    protected readonly kind = "armor" as const;
    protected project(entity: PackArmor, revision?: string): FullArmor {
        return { name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
            origin: "pack", packRevision: revision, source: sourceForUi(entity.source), ...entity.data };
    }
    protected serialize(item: FullArmor, previous?: PackArmor): PackArmor {
        const projected = previous && this.project(previous);
        return { entityId: item.url, kind: "armor", name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        }, source: sourceFromUi(item.source, previous?.source), data: {
            type: item.type, armorClass: item.armorClass, price: item.price, weight: item.weight,
            description: item.description, disadvantage: item.disadvantage, requirement: item.requirement, duration: item.duration,
        } };
    }
    protected catalogFilter(filter: ArmoryFilters | null): CatalogFilter {
        return { sourceLabels: filter?.sources, armorTypes: filter?.types };
    }
    async getAllFilters(): Promise<ArmoryFilters> {
        const items = await this.list(null, null);
        return { types: [...new Set(items.map(item => item.type.name))], sources: sortSources([...new Set(items.map(sourceLabel))]) };
    }
    async groupItems(items: SmallArmor[]): Promise<Group<SmallArmor>[]> {
        const groups = new Map<string, SmallArmor[]>();
        for (const item of items) {
            const group = groups.get(item.type.name);
            if (group) group.push(item); else groups.set(item.type.name, [item]);
        }
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems })).sort((a, b) => a.sort.localeCompare(b.sort));
    }
    createEmptyFullItem(): FullArmor {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", source: sourceForUi(undefined), type: { name: "" },
            armorClass: "", price: "", weight: 0, description: "", duration: "" };
    }
}
