import type { CatalogFilter } from "src/data/content-pack/rows";
import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { BaseItem } from "src/domain/models/common/BaseItem";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { Group, PageRequest, PageResult, Repository } from "src/domain/repositories/Repository";

/** Common catalog lifecycle; entity-specific projections and filters stay typed. */
export abstract class PackCatalogRepository<K extends PackEntity["kind"], Small extends BaseItem, Full extends Small, Filter>
implements Repository<Small, Full, Filter> {
    protected abstract readonly kind: K;
    protected service?: ContentPackService;
    private unsubscribe?: () => void;
    private readonly listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, id: string) => this.service?.favoriteIds(this.kind).includes(id) ?? false,
        listUrls: (_kind: string) => this.service?.favoriteIds(this.kind) ?? [],
        set: async (_kind: string, id: string, favorite: boolean) => (await this.getService()).setFavorite(id, favorite),
    };

    constructor(protected readonly getService: () => Promise<ContentPackService>) {}
    protected abstract project(entity: Extract<PackEntity, { kind: K }>, revision?: string): Full;
    protected abstract serialize(item: Full, previous?: Extract<PackEntity, { kind: K }>): Extract<PackEntity, { kind: K }>;
    protected abstract catalogFilter(filter: Filter | null): CatalogFilter;
    abstract getAllFilters(): Promise<Filter | null>;
    abstract groupItems(items: Small[]): Promise<Group<Small>[]>;
    abstract createEmptyFullItem(): Full;

    async initialize(): Promise<void> {
        this.service = await this.getService();
        this.unsubscribe = this.service.subscribe(() => this.notifyExternalChange(""));
    }
    dispose(): void { this.unsubscribe?.(); this.listeners.clear(); this.service = undefined; }
    subscribeExternalChanges(listener: (url: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    notifyExternalChange(url: string): void { for (const listener of this.listeners) listener(url); }
    protected async list(name: string | null, filter: Filter | null, page?: CatalogFilter["page"]): Promise<Full[]> {
        return (await this.getService()).list({ ...this.catalogFilter(filter), kind: this.kind, search: name ?? undefined, page })
            .filter((entity): entity is Extract<PackEntity, { kind: K }> => entity.kind === this.kind)
            .map(entity => this.project(entity));
    }
    getAllSmallItems(): Promise<Small[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: Filter | null): Promise<Small[]> { return this.list(name, filter); }
    async getSmallItemsPage(filter: Filter | null, request: PageRequest): Promise<PageResult<Small>> {
        const items = await this.list(null, filter, { offset: request.offset, limit: request.limit + 1 });
        return { items: items.slice(0, request.limit), hasMore: items.length > request.limit };
    }
    async getFavoriteSmallItems(filter: Filter | null): Promise<Small[]> {
        const favorites = new Set((await this.getService()).favoriteIds(this.kind));
        return (await this.list(null, filter)).filter(item => favorites.has(item.url));
    }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(id: string): Promise<Full | null> {
        if (!entityIdSchema.safeParse(id).success) return null;
        const current = (await this.getService()).getVisible(id);
        return current?.entity.kind === this.kind ? this.project(current.entity as Extract<PackEntity, { kind: K }>, current.revision) : null;
    }
    async getFullItemByName(name: string): Promise<Full | null> {
        const normalized = name.normalize("NFKC").toLowerCase();
        const matches = (await this.list(name, null)).filter(item =>
            [item.name.rus, item.name.eng].some(value => value.normalize("NFKC").toLowerCase() === normalized));
        return matches.length === 1 ? this.getFullItemByUrl(matches[0].url) : null;
    }
    getFullItemBySmallItem(item: Small): Promise<Full | null> { return this.getFullItemByUrl(item.url); }
    async putItem(item: Full, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok: false, code: "url-required", message: "Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok: false, code: "manual-url-immutable", message: "ID сохранённой карточки нельзя изменить." };
        try {
            const service = await this.getService();
            const previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || previous.entity.kind !== this.kind || !item.packRevision || previous.revision !== item.packRevision)) {
                throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            }
            const entity = this.serialize(item, previous?.entity as Extract<PackEntity, { kind: K }> | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!);
            else await service.createVisible(entity);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: "save-failed", message: error instanceof Error ? error.message : "Не удалось сохранить карточку." };
        }
    }
    async deleteItem(id: string): Promise<boolean> {
        try {
            const service = await this.getService();
            const current = service.getVisible(id);
            if (!current || current.entity.kind !== this.kind) return false;
            await service.removeVisible(id, current.revision);
            return true;
        } catch { return false; }
    }
}
