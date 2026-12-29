import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { FullClass } from "src/domain/models/class/FullClass";
import type { SmallClass } from "src/domain/models/class/SmallClass";
import type { ClassesFilters } from "src/domain/models/class/ClassesFilters";
import type { Group, Repository } from "src/domain/repositories/Repository";
import { sortSources } from "src/domain/utils/SourceSorter";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackClass = Extract<PackEntity, { kind: "class" | "subclass" }>;

function classForUi(entity: PackClass, revision?: string): FullClass {
    return {
        name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
        origin: "pack", packRevision: revision, source: sourceForUi(entity.source), id: 0, dice: entity.data.dice, associatedHtml: entity.data.content, isArchetype: entity.kind === "subclass", parentClassUrl: entity.kind === "subclass" ? entity.data.parentId : undefined, archetypeType: entity.kind === "subclass" ? entity.data.archetypeType : undefined, progression: entity.data.progression,
    };
}

function classFromUi(item: FullClass, previous?: PackClass): PackClass {
    const projected = previous && classForUi(previous);
    return {
        entityId: item.url, kind: item.isArchetype ? "subclass" : "class",
        name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        },
        source: sourceFromUi(item.source, previous?.source),
        data: item.isArchetype ? { dice: item.dice, content: item.associatedHtml, progression: item.progression, parentId: item.parentClassUrl ?? "", archetypeType: item.archetypeType } : { dice: item.dice, content: item.associatedHtml, progression: item.progression },
    } as PackClass;
}

function sourceLabel(item: SmallClass): string {
    return item.source.shortName + (item.source.group.shortName !== "Basic" ? "*" : "");
}

export class PackClassRepository implements Repository<SmallClass, FullClass, ClassesFilters> {
    private unsubscribe?: () => void;
    private service?: ContentPackService;
    private readonly listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, url: string) => this.service?.favoriteIds("class").concat(this.service?.favoriteIds("subclass") ?? []).includes(url) ?? false,
        listUrls: (_kind: string) => this.service?.favoriteIds("class").concat(this.service?.favoriteIds("subclass") ?? []) ?? [],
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

    private async list(name: string | null, filter: ClassesFilters | null): Promise<FullClass[]> {
        return (await this.getService()).list({ search: name ?? undefined, sourceLabels: filter?.sources, diceTypes: filter?.diceTypes })
            .filter((entity): entity is PackClass => entity.kind === "class" || entity.kind === "subclass").map(entity => classForUi(entity));
    }
    async getAllFilters(): Promise<ClassesFilters> {
        const items = await this.list(null, null); return { sources: sortSources([...new Set(items.map(sourceLabel))]), diceTypes: [...new Set(items.map(item => item.dice))].sort((a, b) => parseInt(a.substring(1)) - parseInt(b.substring(1)) || a.localeCompare(b)) };
    }
    getAllSmallItems(): Promise<SmallClass[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: ClassesFilters | null): Promise<SmallClass[]> { return this.list(name, filter); }
    async getFavoriteSmallItems(filter: ClassesFilters | null): Promise<SmallClass[]> {
        const favorites = new Set([...(await this.getService()).favoriteIds("class"), ...(await this.getService()).favoriteIds("subclass")]);
        return (await this.list(null, filter)).filter(item => favorites.has(item.url));
    }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(url: string): Promise<FullClass | null> {
        if (!entityIdSchema.safeParse(url).success) return null;
        const current = (await this.getService()).getVisible(url);
        if (!current || (current.entity.kind !== "class" && current.entity.kind !== "subclass")) return null;
        const result = classForUi(current.entity, current.revision);
        if (current.entity.kind === "class") {
            result.archetypes = (await this.getService()).list({ kind: "subclass", parentClassId: url })
                .filter((entity): entity is Extract<PackEntity, { kind: "subclass" }> => entity.kind === "subclass")
                .map(entity => classForUi(entity));
        }
        return result;
    }
    async getFullItemByName(name: string): Promise<FullClass | null> {
        const normalized = name.normalize("NFKC").toLowerCase();
        const matches = (await this.list(name, null)).filter(item =>
            [item.name.rus, item.name.eng].some(value => value.normalize("NFKC").toLowerCase() === normalized));
        return matches.length === 1 ? this.getFullItemByUrl(matches[0].url) : null;
    }
    getFullItemBySmallItem(item: SmallClass): Promise<FullClass | null> { return this.getFullItemByUrl(item.url); }
    async groupItems(items: SmallClass[]): Promise<Group<SmallClass>[]> {
        const groups = new Map<string, SmallClass[]>();
        for (const item of items) {
            const group = groups.get(item.source.shortName);
            if (group) group.push(item);
            else groups.set(item.source.shortName, [item]);
        }
        const order = ["PHB", "XGE", "TCE"];
        return [...groups].map(([sort, smallItems]) => ({ sort, smallItems }))
            .sort((a, b) => { const ai = order.indexOf(a.sort), bi = order.indexOf(b.sort); return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi) || a.sort.localeCompare(b.sort); });
    }
    async putItem(item: FullClass, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok: false, code: "url-required", message: "Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok: false, code: "manual-url-immutable", message: "ID сохранённой карточки нельзя изменить." };
        try {
            const service = await this.getService();
            const previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || (previous.entity.kind !== "class" && previous.entity.kind !== "subclass") || !item.packRevision || previous.revision !== item.packRevision)) {
                throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            }
            const entity = classFromUi(item, previous?.entity as PackClass | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!);
            else await service.createVisible(entity);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: "save-failed", message: error instanceof Error ? error.message : "Не удалось сохранить класс." };
        }
    }
    async deleteItem(url: string): Promise<boolean> {
        try {
            const service = await this.getService();
            const current = service.getVisible(url);
            if (!current || (current.entity.kind !== "class" && current.entity.kind !== "subclass")) return false;
            await service.removeVisible(url, current.revision);
            return true;
        } catch { return false; }
    }
    createEmptyFullItem(): FullClass {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", source: sourceForUi(undefined), id: 0, dice: "", isArchetype: false };
    }
}
