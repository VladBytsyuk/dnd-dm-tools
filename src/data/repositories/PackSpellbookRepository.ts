import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { FullSpell } from "src/domain/models/spell/FullSpell";
import type { SmallSpell } from "src/domain/models/spell/SmallSpell";
import type { SpellbookFilters } from "src/domain/models/spell/SpellbookFilters";
import type { Group, PageRequest, PageResult } from "src/domain/repositories/Repository";
import type { Spellbook } from "src/domain/repositories/Spellbook";
import { sortSources } from "src/domain/utils/SourceSorter";
import { preserve, sourceForUi, sourceFromUi } from "./packProjection";

type PackSpell = Extract<PackEntity, { kind: "spell" }>;
type Link = NonNullable<PackSpell["data"]["classes"]>[number];

function spellForUi(entity: PackSpell, revision?: string): FullSpell {
    const links = (values: Link[] | undefined) => values?.map(value => ({
        name: value.label ?? value.entityId, url: value.entityId, icon: value.icon, class: value.class,
    }));
    return {
        name: { rus: entity.name.ru ?? "", eng: entity.name.en ?? "" }, url: entity.entityId,
        origin: "pack", packRevision: revision, source: sourceForUi(entity.source),
        ...entity.data, classes: links(entity.data.classes), subclasses: links(entity.data.subclasses),
    };
}

function spellFromUi(item: FullSpell, previous?: PackSpell): PackSpell {
    const old = previous?.data;
    const projected = previous && spellForUi(previous);
    const links = (values: FullSpell["classes"], original: Link[] | undefined): Link[] | undefined => {
        if (values === undefined) return undefined;
        const used = new Set<number>();
        return values.map((value, index) => {
            let oldIndex = original?.findIndex((entry, i) => !used.has(i) && entry.entityId === value.url
                && (entry.label ?? entry.entityId) === value.name) ?? -1;
            if (oldIndex < 0 && original?.[index]?.entityId === value.url && !used.has(index)) oldIndex = index;
            if (oldIndex < 0) oldIndex = original?.findIndex((entry, i) => !used.has(i) && entry.entityId === value.url) ?? -1;
            if (oldIndex >= 0) used.add(oldIndex);
            const prior = original?.[oldIndex];
            return {
                entityId: value.url,
                label: prior?.entityId === value.url && value.name === (prior.label ?? prior.entityId) ? prior.label : value.name,
                icon: value.icon, class: value.class,
            };
        });
    };
    return {
        entityId: item.url, kind: "spell",
        name: {
            ru: preserve(item.name.rus, projected?.name.rus ?? "", previous?.name.ru) || undefined,
            en: preserve(item.name.eng, projected?.name.eng ?? "", previous?.name.en) || undefined,
        },
        source: sourceFromUi(item.source, previous?.source),
        data: {
            level: item.level, school: item.school,
            additionalType: item.additionalType,
            components: {
                v: item.components.v,
                s: item.components.s,
                m: item.components.m,
            },
            time: item.time, range: item.range, duration: item.duration,
            concentration: item.concentration, ritual: item.ritual, description: item.description,
            upper: item.upper,
            classes: links(item.classes, old?.classes), subclasses: links(item.subclasses, old?.subclasses),
        },
    };
}

/** The existing spell UI reads and writes the current installed-pack catalog. */
export class PackSpellbookRepository implements Spellbook {
    private unsubscribe?: () => void;
    private service?: ContentPackService;
    private readonly listeners = new Set<(url: string) => void>();
    readonly favorites = {
        has: (_kind: string, url: string) => this.service?.favoriteIds("spell").includes(url) ?? false,
        listUrls: (_kind: string) => this.service?.favoriteIds("spell") ?? [],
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

    private async list(name: string | null, filter: SpellbookFilters | null): Promise<FullSpell[]> {
        const service = await this.getService();
        return service.list({ kind: "spell", search: name ?? undefined, levels: filter?.levels,
            schools: filter?.schools, sources: filter?.sources, classIds: this.classFilter(filter) })
            .filter((entity): entity is PackSpell => entity.kind === "spell")
            .map(entity => spellForUi(entity));
    }
    private classFilter(filter: SpellbookFilters | null): string[] | undefined {
        return filter?.classes?.filter((value): value is string => typeof value === "string");
    }
    async getAllFilters(): Promise<SpellbookFilters> {
        const items = await this.list(null, null);
        return { levels: [...new Set(items.map(item => item.level))].sort((a, b) => a - b),
            schools: [...new Set(items.map(item => item.school))],
            sources: sortSources([...new Set(items.map(item => item.source.shortName).filter(Boolean))]),
            classes: [...new Set(items.flatMap(item => item.classes?.map(value => value.url) ?? []))].sort() };
    }
    getAllSmallItems(): Promise<SmallSpell[]> { return this.list(null, null); }
    getFilteredSmallItems(name: string | null, filter: SpellbookFilters | null): Promise<SmallSpell[]> { return this.list(name, filter); }
    async getFavoriteSmallItems(filter: SpellbookFilters | null): Promise<SmallSpell[]> {
        const favorites = new Set((await this.getService()).favoriteIds("spell"));
        return (await this.list(null, filter)).filter(item => favorites.has(item.url));
    }
    async getSmallItemsPage(filter: SpellbookFilters | null, request: PageRequest): Promise<PageResult<SmallSpell>> {
        const service = await this.getService();
        const items = service.list({ kind: "spell", levels: filter?.levels, schools: filter?.schools, sources: filter?.sources,
            classIds: this.classFilter(filter),
            page: { offset: request.offset, limit: request.limit + 1 } })
            .filter((entity): entity is PackSpell => entity.kind === "spell").map(entity => spellForUi(entity));
        return { items: items.slice(0, request.limit), hasMore: items.length > request.limit };
    }
    async getAllSmallItemNames(): Promise<string[]> { return (await this.list(null, null)).map(item => item.name.rus || item.name.eng); }
    async getFullItemByUrl(url: string): Promise<FullSpell | null> {
        if (!entityIdSchema.safeParse(url).success) return null;
        const service = await this.getService();
        const current = service.getVisible(url);
        return current?.entity.kind === "spell" ? spellForUi(current.entity, current.revision) : null;
    }
    async getFullItemByName(name: string): Promise<FullSpell | null> {
        const normalized = name.normalize("NFKC").toLowerCase();
        const matches = (await this.list(name, null)).filter(item =>
            [item.name.rus, item.name.eng].some(value => value.normalize("NFKC").toLowerCase() === normalized));
        return matches.length === 1 ? this.getFullItemByUrl(matches[0].url) : null;
    }
    getFullItemBySmallItem(item: SmallSpell): Promise<FullSpell | null> { return this.getFullItemByUrl(item.url); }
    async groupItems(items: SmallSpell[]): Promise<Group<SmallSpell>[]> {
        const groups = new Map<number, SmallSpell[]>();
        for (const item of items) {
            const group = groups.get(item.level);
            if (group) group.push(item);
            else groups.set(item.level, [item]);
        }
        return [...groups].sort(([a], [b]) => a - b).map(([level, smallItems]) => ({ sort: String(level), smallItems }));
    }
    async putItem(item: FullSpell, context: ItemSaveContext = {}): Promise<ItemSaveResult> {
        if (!entityIdSchema.safeParse(item.url).success) return { ok: false, code: "url-required", message: "Укажите полный ID в формате packId:localId." };
        if (context.originalUrl && context.originalUrl !== item.url) return { ok: false, code: "manual-url-immutable", message: "ID сохранённой карточки нельзя изменить." };
        try {
            const service = await this.getService();
            const previous = context.originalUrl ? service.getVisible(context.originalUrl) : undefined;
            if (context.originalUrl && (!previous || previous.entity.kind !== "spell" || !item.packRevision || previous.revision !== item.packRevision)) {
                throw new Error("Карточка изменилась или больше недоступна. Откройте её заново.");
            }
            const entity = spellFromUi(item, previous?.entity as PackSpell | undefined);
            if (previous) await service.editVisible(entity, item.packRevision!);
            else await service.createVisible(entity);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: "save-failed", message: error instanceof Error ? error.message : "Не удалось сохранить заклинание." };
        }
    }
    async deleteItem(url: string): Promise<boolean> {
        try {
            const service = await this.getService();
            const current = service.getVisible(url);
            if (!current || current.entity.kind !== "spell") return false;
            await service.removeVisible(url, current.revision);
            return true;
        } catch { return false; }
    }
    createEmptyFullItem(): FullSpell {
        return { name: { rus: "", eng: "" }, url: "", origin: "pack", level: 0, school: "", components: {},
            source: sourceForUi(undefined), time: "", range: "", duration: "", description: "" };
    }
}
