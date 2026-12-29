import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import { EmptyFullRace, type FullRace } from "src/domain/models/race/FullRace";
import type { SmallRace } from "src/domain/models/race/SmallRace";
import type { RaceFilters } from "src/domain/models/race/RaceFilters";
import type { Group, Repository } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type Entry = Extract<PackEntity, { kind: "race" | "subrace" }>;
const label = (item: SmallRace) => item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
function project(entity: Entry, revision?: string): FullRace {
    const { imageId, additionalSections, ...data } = entity.data;
    return { ...data, name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
        origin: "pack", packRevision: revision, source: sourceForUi(entity.source), imageId,
        image: imageId ? `dnd:${imageId}` : undefined, parentId: entity.kind === "subrace" ? entity.data.parentId : undefined,
        additionalSections: additionalSections?.map(section => ({ title: section.title, html: section.markdown })) };
}
function serialize(item: FullRace, previous?: Entry): Entry {
    const original = previous && project(previous);
    const data = { type: item.type, group: item.group, imageId: item.imageId, abilities: item.abilities, size: item.size,
        description: item.description, speed: item.speed, skills: item.skills,
        additionalSections: item.additionalSections?.map(section => ({ title: section.title, markdown: section.html })) };
    const envelope = { entityId: item.url, name: { ru: preserve(item.name.rus, original?.name.rus ?? "", previous?.name.ru) || undefined,
        en: preserve(item.name.eng, original?.name.eng ?? "", previous?.name.en) || undefined }, source: sourceFromUi(item.source, previous?.source) };
    return item.parentId ? { ...envelope, kind: "subrace", data: { ...data, parentId: item.parentId } } : { ...envelope, kind: "race", data };
}
export class PackRaceRepository implements Repository<SmallRace, FullRace, RaceFilters> {
    private service?: ContentPackService;
    private unsubscribe?: () => void;
    private listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, id: string) => [...(this.service?.favoriteIds("race") ?? []), ...(this.service?.favoriteIds("subrace") ?? [])].includes(id),
        listUrls: (_kind: string) => [...(this.service?.favoriteIds("race") ?? []), ...(this.service?.favoriteIds("subrace") ?? [])],
        set: async (_kind: string, id: string, favorite: boolean) => (await this.getService()).setFavorite(id, favorite),
    };
    constructor(private readonly getService: () => Promise<ContentPackService>) {}
    async initialize(): Promise<void> { this.service = await this.getService(); this.unsubscribe = this.service.subscribe(() => this.notifyExternalChange("")); }
    dispose(): void { this.unsubscribe?.(); this.listeners.clear(); this.service = undefined; }
    subscribeExternalChanges(listener: (url: string) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
    notifyExternalChange(url: string): void { for (const listener of this.listeners) listener(url); }
    private async list(name: string | null, filter: RaceFilters | null): Promise<FullRace[]> {
        return (await this.getService()).list({ search: name ?? undefined, sourceLabels: filter?.sources, raceTypes: filter?.types, raceAbilities: filter?.abilities })
            .filter((entity): entity is Entry => entity.kind === "race" || entity.kind === "subrace").map(entity => project(entity));
    }
    async getAllFilters(): Promise<RaceFilters> { const items = await this.list(null, null); return { abilities: [...new Set(items.flatMap(item => item.abilities.map(a => a.key)))].sort(), types: [...new Set(items.map(item => item.type.name))].sort(), sources: sortSources([...new Set(items.map(label))]) }; }
    getAllSmallItems(): Promise<SmallRace[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: RaceFilters | null): Promise<SmallRace[]> { return this.list(name, filter); }
    async getFavoriteSmallItems(filter: RaceFilters | null): Promise<SmallRace[]> { const ids = new Set(this.favorites.listUrls("")); return (await this.list(null, filter)).filter(item => ids.has(item.url)); }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(id: string): Promise<FullRace | null> {
        if (!entityIdSchema.safeParse(id).success) return null;
        const service = await this.getService(), current = service.getVisible(id);
        if (!current || (current.entity.kind !== "race" && current.entity.kind !== "subrace")) return null;
        const result = project(current.entity, current.revision);
        if (current.entity.kind === "race") result.subraces = service.list({ kind: "subrace", parentRaceId: id }).filter((e): e is Extract<Entry, { kind: "subrace" }> => e.kind === "subrace").map(e => project(e));
        return result;
    }
    async getFullItemByName(name: string): Promise<FullRace | null> { const key = name.normalize("NFKC").toLowerCase(); const items = (await this.list(name, null)).filter(item => [item.name.rus,item.name.eng].some(n => n.normalize("NFKC").toLowerCase() === key)); return items.length === 1 ? this.getFullItemByUrl(items[0].url) : null; }
    getFullItemBySmallItem(item: SmallRace): Promise<FullRace | null> { return this.getFullItemByUrl(item.url); }
    async groupItems(items: SmallRace[]): Promise<Group<SmallRace>[]> { const groups = new Map<string, SmallRace[]>(); for (const item of items) { const key = item.type.name; groups.set(key, [...(groups.get(key) ?? []), item]); } return [...groups].map(([sort, smallItems]) => ({ sort, smallItems })).sort((a,b) => a.sort.localeCompare(b.sort, "ru-RU")); }
    async putItem(item: FullRace, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok:false, code:"url-required", message:"Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok:false, code:"manual-url-immutable", message:"ID сохранённой карточки нельзя изменить." };
        try { const service = await this.getService(), previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || (previous.entity.kind !== "race" && previous.entity.kind !== "subrace") || !item.packRevision || previous.revision !== item.packRevision)) throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            const entity = serialize(item, previous?.entity as Entry | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!); else await service.createVisible(entity);
            return { ok:true };
        } catch (error) { return { ok:false, code:"save-failed", message:error instanceof Error ? error.message : "Не удалось сохранить расу." }; }
    }
    async deleteItem(id: string): Promise<boolean> { try { const service = await this.getService(), current = service.getVisible(id); if (!current || (current.entity.kind !== "race" && current.entity.kind !== "subrace")) return false; await service.removeVisible(id,current.revision); return true; } catch { return false; } }
    createEmptyFullItem(): FullRace { return { ...EmptyFullRace(), origin:"pack", source:sourceForUi(undefined) }; }
}
