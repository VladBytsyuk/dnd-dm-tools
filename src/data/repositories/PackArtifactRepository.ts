import type { CatalogFilter } from "src/data/content-pack/rows";
import type { PackEntity } from "src/domain/content-pack/schemas";
import type { SmallArtifact } from "src/domain/models/artifact/SmallArtifact";
import type { FullArtifact } from "src/domain/models/artifact/FullArtifact";
import type { ArtifactoryFilters } from "src/domain/models/artifact/ArtifactoryFilters";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { PackCatalogRepository } from "./PackCatalogRepository";
import { sourceForUi, sourceFromUi } from "./packProjection";

type Entry = Extract<PackEntity, {kind: "magic-item"}>;
const label = (item: SmallArtifact) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
export class PackArtifactRepository extends PackCatalogRepository<"magic-item", SmallArtifact, FullArtifact, ArtifactoryFilters> {
    protected readonly kind = "magic-item" as const;
    protected project(entity: Entry, revision?: string): FullArtifact {
        const { detailType, ...data } = entity.data;
        return { name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId, origin: "pack", packRevision: revision, source: sourceForUi(entity.source), ...data,
            detailType: detailType?.map(({entityId, ...v}) => ({...v, url: entityId})) };
    }
    protected serialize(item: FullArtifact, previous?: Entry): Entry {
        return { entityId: item.url, kind: "magic-item", name: {ru: item.name.rus || undefined, en: item.name.eng || undefined}, source: sourceFromUi(item.source, previous?.source), data: {
            type: item.type, price: item.price, rarity: item.rarity, customization: item.customization, homebrew: item.homebrew,
            description: item.description, detailType: item.detailType?.map(({url, ...v}) => ({...v, entityId: url})), cost: item.cost, images: item.images, detailCustomization: item.detailCustomization,
        }};
    }
    protected catalogFilter(filter: ArtifactoryFilters | null): CatalogFilter { return {sourceLabels: filter?.sources, artifactTypes: filter?.types, artifactRarities: filter?.rarities}; }
    async getAllFilters(): Promise<ArtifactoryFilters> { const items = await this.list(null, null); return {types: [...new Set(items.map(x => x.type.name))], sources: sortSources([...new Set(items.map(label))]), rarities: [...new Set(items.map(x => x.rarity.short))]}; }
    async groupItems(items: SmallArtifact[]): Promise<Group<SmallArtifact>[]> { const groups = new Map<string, SmallArtifact[]>(); for (const item of items) { const key = item.rarity.type === "common" ? "O" : item.rarity.short; const list = groups.get(key); if (list) list.push(item); else groups.set(key, [item]); } const order = ["O", "Н", "Р", "OР", "Л", "А", "~"]; return [...groups].map(([sort, smallItems]) => ({sort, smallItems})).sort((a,b) => (order.indexOf(a.sort) < 0 ? 99 : order.indexOf(a.sort)) - (order.indexOf(b.sort) < 0 ? 99 : order.indexOf(b.sort))); }
    createEmptyFullItem(): FullArtifact { return {name: {rus: "", eng: ""}, url: "", origin: "pack", source: sourceForUi(undefined), type: {name: ""}, price: {dmg: null, xge: null}, rarity: {type: "", name: "", short: ""}, description: ""}; }
}
