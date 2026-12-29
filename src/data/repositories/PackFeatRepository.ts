import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { FullFeat } from "src/domain/models/feat/FullFeat";
import type { SmallFeat } from "src/domain/models/feat/SmallFeat";
import type { FeatsFilters } from "src/domain/models/feat/FeatsFilters";
import type { Feats } from "src/domain/repositories/Feats";
import type { Group } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackFeat = Extract<PackEntity, { kind: "feat" }>;

function featForUi(entity: PackFeat, revision?: string): FullFeat {
    return {
        name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
        origin: "pack", packRevision: revision, source: sourceForUi(entity.source), ...entity.data,
    };
}

function featFromUi(item: FullFeat, previous?: PackFeat): PackFeat {
    const projected = previous && featForUi(previous);
    return {
        entityId: item.url, kind: "feat",
        name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        },
        source: sourceFromUi(item.source, previous?.source),
        data: { requirements: item.requirements, description: item.description, homebrew: item.homebrew },
    };
}

function sourceLabel(item: SmallFeat): string {
    return item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
}

export class PackFeatRepository implements Feats {
    private unsubscribe?: () => void;
    private service?: ContentPackService;
    private readonly listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, url: string) => this.service?.favoriteIds("feat").includes(url) ?? false,
        listUrls: (_kind: string) => this.service?.favoriteIds("feat") ?? [],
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

    private async list(name: string | null, filter: FeatsFilters | null): Promise<FullFeat[]> {
        return (await this.getService()).list({ kind: "feat", search: name ?? undefined, sourceLabels: filter?.sources })
            .filter((entity): entity is PackFeat => entity.kind === "feat").map(entity => featForUi(entity));
    }
    async getAllFilters(): Promise<FeatsFilters> {
        return { sources: sortSources([...new Set((await this.list(null, null)).map(sourceLabel))]) };
    }
    getAllSmallItems(): Promise<SmallFeat[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: FeatsFilters | null): Promise<SmallFeat[]> { return this.list(name, filter); }
    async getFavoriteSmallItems(filter: FeatsFilters | null): Promise<SmallFeat[]> {
        const favorites = new Set((await this.getService()).favoriteIds("feat"));
        return (await this.list(null, filter)).filter(item => favorites.has(item.url));
    }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(url: string): Promise<FullFeat | null> {
        if (!entityIdSchema.safeParse(url).success) return null;
        const current = (await this.getService()).getVisible(url);
        return current?.entity.kind === "feat" ? featForUi(current.entity, current.revision) : null;
    }
    async getFullItemByName(name: string): Promise<FullFeat | null> {
        const normalized = name.normalize("NFKC").toLowerCase();
        const matches = (await this.list(name, null)).filter(item =>
            [item.name.rus, item.name.eng].some(value => value.normalize("NFKC").toLowerCase() === normalized));
        return matches.length === 1 ? this.getFullItemByUrl(matches[0].url) : null;
    }
    getFullItemBySmallItem(item: SmallFeat): Promise<FullFeat | null> { return this.getFullItemByUrl(item.url); }
    async groupItems(items: SmallFeat[]): Promise<Group<SmallFeat>[]> {
        const groups = new Map<string, SmallFeat[]>();
        for (const item of items) {
            const group = groups.get(item.source.name);
            if (group) group.push(item);
            else groups.set(item.source.name, [item]);
        }
        const order = sortSources([...new Set(items.map(sourceLabel))]);
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems }))
            .sort((a, b) => order.indexOf(sourceLabel(a.smallItems[0])) - order.indexOf(sourceLabel(b.smallItems[0])));
    }
    async putItem(item: FullFeat, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok: false, code: "url-required", message: "Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok: false, code: "manual-url-immutable", message: "ID сохранённой карточки нельзя изменить." };
        try {
            const service = await this.getService();
            const previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || previous.entity.kind !== "feat" || !item.packRevision || previous.revision !== item.packRevision)) {
                throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            }
            const entity = featFromUi(item, previous?.entity as PackFeat | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!);
            else await service.createVisible(entity);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: "save-failed", message: error instanceof Error ? error.message : "Не удалось сохранить черту." };
        }
    }
    async deleteItem(url: string): Promise<boolean> {
        try {
            const service = await this.getService();
            const current = service.getVisible(url);
            if (!current || current.entity.kind !== "feat") return false;
            await service.removeVisible(url, current.revision);
            return true;
        } catch { return false; }
    }
    createEmptyFullItem(): FullFeat {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", source: sourceForUi(undefined), requirements: "", description: "" };
    }
}
