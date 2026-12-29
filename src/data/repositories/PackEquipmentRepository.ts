import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { FullItem } from "src/domain/models/items/FullItem";
import type { SmallItem } from "src/domain/models/items/SmallItem";
import type { EquipmentFilters } from "src/domain/models/items/EquipmentFilters";
import type { Equipment } from "src/domain/repositories/Equipment";
import type { Group, PageRequest, PageResult } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackEquipment = Extract<PackEntity, { kind: "equipment" }>;

function equipmentForUi(entity: PackEquipment, revision?: string): FullItem {
    return {
        name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
        origin: "pack", packRevision: revision, source: sourceForUi(entity.source), ...entity.data,
    };
}

function equipmentFromUi(item: FullItem, previous?: PackEquipment): PackEquipment {
    const projected = previous && equipmentForUi(previous);
    return {
        entityId: item.url, kind: "equipment",
        name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        },
        source: sourceFromUi(item.source, previous?.source),
        data: { price: item.price, weight: item.weight, categories: item.categories, description: item.description, homebrew: item.homebrew },
    };
}

function sourceLabel(item: SmallItem): string {
    return item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
}

export class PackEquipmentRepository implements Equipment {
    private unsubscribe?: () => void;
    private service?: ContentPackService;
    private readonly listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, url: string) => this.service?.favoriteIds("equipment").includes(url) ?? false,
        listUrls: (_kind: string) => this.service?.favoriteIds("equipment") ?? [],
        set: async (_kind: string, url: string, favorite: boolean) => (await this.getService()).setFavorite(url, favorite),
    };

    constructor(private readonly getService: () => Promise<ContentPackService>) {}
    async initialize(): Promise<void> {
        const service = await this.getService();
        this.service = service;
        this.unsubscribe = service.subscribe(() => this.notifyExternalChange(""));
    }
    dispose(): void { this.unsubscribe?.(); this.listeners.clear(); this.service = undefined; }
    subscribeExternalChanges(listener: (url: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    notifyExternalChange(url: string): void { for (const listener of this.listeners) listener(url); }

    private async list(name: string | null, filter: EquipmentFilters | null): Promise<FullItem[]> {
        return (await this.getService()).list({ kind: "equipment", search: name ?? undefined, sourceLabels: filter?.sources,
            categories: this.categoryFilter(filter) })
            .filter((entity): entity is PackEquipment => entity.kind === "equipment").map(entity => equipmentForUi(entity));
    }
    private categoryFilter(filter: EquipmentFilters | null): string[] | undefined {
        return filter?.categories?.filter((value): value is string => typeof value === "string");
    }
    async getAllFilters(): Promise<EquipmentFilters> {
        const items = await this.list(null, null);
        return { sources: sortSources([...new Set(items.map(sourceLabel))]), categories: [...new Set(items.flatMap(item => item.categories))].sort() };
    }
    getAllSmallItems(): Promise<SmallItem[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: EquipmentFilters | null): Promise<SmallItem[]> { return this.list(name, filter); }
    async getSmallItemsPage(filter: EquipmentFilters | null, request: PageRequest): Promise<PageResult<SmallItem>> {
        const items = (await this.getService()).list({ kind: "equipment", sourceLabels: filter?.sources,
            categories: this.categoryFilter(filter), page: { offset: request.offset, limit: request.limit + 1 } })
            .filter((entity): entity is PackEquipment => entity.kind === "equipment").map(entity => equipmentForUi(entity));
        return { items: items.slice(0, request.limit), hasMore: items.length > request.limit };
    }
    async getFavoriteSmallItems(filter: EquipmentFilters | null): Promise<SmallItem[]> {
        const favorites = new Set((await this.getService()).favoriteIds("equipment"));
        return (await this.list(null, filter)).filter(item => favorites.has(item.url));
    }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(url: string): Promise<FullItem | null> {
        if (!entityIdSchema.safeParse(url).success) return null;
        const current = (await this.getService()).getVisible(url);
        return current?.entity.kind === "equipment" ? equipmentForUi(current.entity, current.revision) : null;
    }
    async getFullItemByName(name: string): Promise<FullItem | null> {
        const normalized = name.normalize("NFKC").toLowerCase();
        const matches = (await this.list(name, null)).filter(item =>
            [item.name.rus, item.name.eng].some(value => value.normalize("NFKC").toLowerCase() === normalized));
        return matches.length === 1 ? this.getFullItemByUrl(matches[0].url) : null;
    }
    getFullItemBySmallItem(item: SmallItem): Promise<FullItem | null> { return this.getFullItemByUrl(item.url); }
    async groupItems(items: SmallItem[]): Promise<Group<SmallItem>[]> {
        const groups = new Map<string, SmallItem[]>();
        for (const item of items) {
            const key = item.name.rus[0] ?? item.name.eng[0] ?? "—";
            const group = groups.get(key);
            if (group) group.push(item);
            else groups.set(key, [item]);
        }
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems }))
            .sort((a, b) => a.sort.localeCompare(b.sort, "ru"));
    }
    async putItem(item: FullItem, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok: false, code: "url-required", message: "Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok: false, code: "manual-url-immutable", message: "ID сохранённой карточки нельзя изменить." };
        try {
            const service = await this.getService();
            const previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || previous.entity.kind !== "equipment" || !item.packRevision || previous.revision !== item.packRevision)) {
                throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            }
            const entity = equipmentFromUi(item, previous?.entity as PackEquipment | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!);
            else await service.createVisible(entity);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: "save-failed", message: error instanceof Error ? error.message : "Не удалось сохранить снаряжение." };
        }
    }
    async deleteItem(url: string): Promise<boolean> {
        try {
            const service = await this.getService();
            const current = service.getVisible(url);
            if (!current || current.entity.kind !== "equipment") return false;
            await service.removeVisible(url, current.revision);
            return true;
        } catch { return false; }
    }
    createEmptyFullItem(): FullItem {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", source: sourceForUi(undefined), categories: [], description: "" };
    }
}
