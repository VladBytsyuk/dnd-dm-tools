import type { CatalogFilter } from "src/data/content-pack/rows";
import type { PackEntity } from "src/domain/content-pack/schemas";
import type { ArsenalFilters } from "src/domain/models/weapon/ArsenalFilters";
import type { FullWeapon } from "src/domain/models/weapon/FullWeapon";
import type { SmallWeapon } from "src/domain/models/weapon/SmallWeapon";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { PackCatalogRepository } from "./PackCatalogRepository";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackWeapon = Extract<PackEntity, { kind: "weapon" }>;
const sourceLabel = (item: SmallWeapon) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");

export class PackWeaponRepository extends PackCatalogRepository<"weapon", SmallWeapon, FullWeapon, ArsenalFilters> {
    protected readonly kind = "weapon" as const;
    protected project(entity: PackWeapon, revision?: string): FullWeapon {
        return { name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
            origin: "pack", packRevision: revision, packRuleset: this.service?.catalogRuleset(), source: sourceForUi(entity.source), ...entity.data,
            properties: entity.data.properties.map(property => ({ name: property.name, description: property.description,
                distance: property.distance, url: property.entityId ?? "" })) };
    }
    protected serialize(item: FullWeapon, previous?: PackWeapon): PackWeapon {
        const projected = previous && this.project(previous);
        return { entityId: item.url, kind: "weapon", name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        }, source: sourceFromUi(item.source, previous?.source), data: {
            type: item.type, damage: item.damage, price: item.price, weight: item.weight, homebrew: item.homebrew,
            special: item.special, description: item.description, mastery2024: item.mastery2024,
            properties: item.properties.map(property => ({ name: property.name, description: property.description ?? "",
                distance: property.distance, entityId: property.url || undefined })),
        } };
    }
    protected catalogFilter(filter: ArsenalFilters | null): CatalogFilter {
        return { sourceLabels: filter?.sources, weaponTypes: filter?.types, damageTypes: filter?.damageTypes, damageDice: filter?.dices };
    }
    async getAllFilters(): Promise<ArsenalFilters> {
        const items = await this.list(null, null);
        return { types: [...new Set(items.map(item => item.type.name))], damageTypes: [...new Set(items.map(item => item.damage.type))],
            dices: [...new Set(items.map(item => item.damage.dice).filter((dice): dice is string => Boolean(dice)))].sort((a, b) => {
                if (a === "1" || b === "1") return a === b ? 0 : a === "1" ? -1 : 1;
                const [aCount, aSize] = a.split("к").map(Number);
                const [bCount, bSize] = b.split("к").map(Number);
                return (aCount - bCount) || (aSize - bSize) || a.localeCompare(b);
            }),
            sources: sortSources([...new Set(items.map(sourceLabel))]) };
    }
    async groupItems(items: SmallWeapon[]): Promise<Group<SmallWeapon>[]> {
        const groups = new Map<string, SmallWeapon[]>();
        for (const item of items) {
            const group = groups.get(item.type.name);
            if (group) group.push(item); else groups.set(item.type.name, [item]);
        }
        const categories = ["Простое", "Воинское", "Экзотическое"];
        const ranges = ["рукопашное", "дальнобойное"];
        const rank = (name: string, values: string[]) => { const index = values.findIndex(value => name.includes(value)); return index < 0 ? values.length : index; };
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems })).sort((a, b) =>
            rank(a.sort, categories) - rank(b.sort, categories) || rank(a.sort, ranges) - rank(b.sort, ranges));
    }
    createEmptyFullItem(): FullWeapon {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", packRuleset: this.service?.catalogRuleset(), source: sourceForUi(undefined), type: { name: "" },
            damage: { type: "" }, price: "", weight: 0, properties: [] };
    }
}
