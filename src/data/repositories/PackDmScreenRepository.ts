import type { ContentPackService } from "src/data/content-pack/service";
import { entityIdSchema, type PackEntity } from "src/domain/content-pack/schemas";
import type { DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
import type { DmScreen } from "src/domain/repositories/DmScreen";
import { sourceForUi, sourceFromUi } from "./packProjection";

type Rule = Extract<PackEntity, {kind:"rule" | "rule-group" | "condition"}>;
type RuleItem = DmScreenItem & { packKind?: Rule["kind"]; conditionCode?: string };
const isRule = (e: PackEntity): e is Rule => e.kind === "rule" || e.kind === "rule-group" || e.kind === "condition";
export class PackDmScreenRepository implements DmScreen {
    private service?: ContentPackService;
    private unsubscribe?: () => void;
    private listeners = new Set<(url:string)=>void>();
    readonly favorites = {
        has: (_kind: string, id: string) => this.favorites.listUrls(_kind).includes(id),
        listUrls: (_kind: string) => this.service ? ["rule-group", "rule", "condition"].flatMap(kind => this.service!.favoriteIds(kind as Rule["kind"])) : [],
        set: async (_kind: string, id: string, favorite: boolean) => (await this.getService()).setFavorite(id, favorite),
    };
    constructor(private readonly getService: () => Promise<ContentPackService>) {}
    async initialize() { this.service = await this.getService(); this.unsubscribe = this.service.subscribe(() => this.notifyExternalChange("")); }
    dispose() { this.unsubscribe?.(); this.listeners.clear(); }
    subscribeExternalChanges(listener:(url:string)=>void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
    notifyExternalChange(url:string) { for (const listener of this.listeners) listener(url); }
    private project(e: Rule, revision?: string): RuleItem {
        return { url:e.entityId, name:{rus:e.name.ru ?? "",eng:e.name.en ?? ""}, origin:"pack", packRevision:revision,
            packKind:e.kind, source:sourceForUi(e.source), order:e.data.order, group:e.data.group, icon:e.data.icon,
            description:e.data.description, parentUrl:e.kind === "rule-group" ? e.data.parentId : e.data.groupId, conditionCode:e.kind === "condition" ? e.data.code : undefined };
    }
    private async list(search?:string):Promise<RuleItem[]> {
        return (await this.getService()).list({search}).filter(isRule).map(e => this.project(e)).sort((a,b)=>a.order-b.order || a.url.localeCompare(b.url));
    }
    async getAllFilters(){return null;}
    async getAllSmallItems(){return this.list();}
    async getFilteredSmallItems(name:string|null){return this.list(name ?? undefined);}
    async getAllSmallItemNames(){return (await this.list()).map(e=>e.name.rus || e.name.eng);}
    async getAllRootItems(){return (await this.list()).filter(e=>!e.parentUrl);}
    async getFilteredItems(name:string){return this.list(name);}
    async getChildrenCount(item:DmScreenItem){return (await this.getChildren(item)).length;}
    async getChildren(item:DmScreenItem){return (await this.list()).filter(e=>e.parentUrl === item.url);}
    async getFullItem(item:DmScreenItem){return this.getFullItemByUrl(item.url);}
    async getFullItemByUrl(id:string){if(!entityIdSchema.safeParse(id).success)return null; const current=(await this.getService()).getVisible(id); return current && isRule(current.entity) ? this.project(current.entity,current.revision) : null;}
    async getFullItemByName(name:string){const items=(await this.list(name)).filter(e=>e.name.rus===name || e.name.eng===name); return items.length===1 ? this.getFullItemByUrl(items[0].url) : null;}
    async getFullItemBySmallItem(item:DmScreenItem){return this.getFullItemByUrl(item.url);}
    async getFavoriteArticles(){const ids=new Set(this.favorites.listUrls("dm-screen"));return (await this.list()).filter(e=>ids.has(e.url));}
    async groupItems(items:DmScreenItem[]){return [{sort:"",smallItems:items}];}
    createEmptyFullItem():RuleItem{return {url:"",name:{rus:"",eng:""},origin:"pack",packKind:"rule",order:0,source:sourceForUi(undefined)};}
    async putItem(item:RuleItem, context:ItemSaveContext={}):Promise<ItemSaveResult>{
        if(!entityIdSchema.safeParse(item.url).success)return {ok:false,code:"url-required",message:"Укажите полный ID packId:localId."};
        if(context.originalUrl && context.originalUrl!==item.url)return {ok:false,code:"manual-url-immutable",message:"ID нельзя изменить."};
        try {const service=await this.getService();const previous=context.originalUrl ? service.getVisible(context.originalUrl):undefined;
            if(context.originalUrl && (!previous || !isRule(previous.entity) || !item.packRevision || previous.revision!==item.packRevision))throw new Error("Карточка изменилась или недоступна.");
            const old=previous?.entity && isRule(previous.entity) ? previous.entity : undefined;
            const kind=old?.kind ?? item.packKind ?? "rule";
            const shared={entityId:item.url,name:{ru:item.name.rus || undefined,en:item.name.eng || undefined},source:sourceFromUi(item.source,old?.source)};
            const data={order:item.order,description:item.description,group:item.group,icon:item.icon};
            const entity:Rule=kind==="condition" ? {...shared,kind,data:{...data,groupId:item.parentUrl || undefined,code:item.conditionCode}} : kind==="rule" ? {...shared,kind,data:{...data,groupId:item.parentUrl || undefined}} : {...shared,kind,data:{...data,parentId:item.parentUrl || undefined}};
            if(previous)await service.editVisible(entity,item.packRevision!);else await service.createVisible(entity);return {ok:true};
        }catch(error){return {ok:false,code:"save-failed",message:error instanceof Error ? error.message : "Ошибка сохранения."};}
    }
    async deleteItem(id:string){try{const s=await this.getService();const e=s.getVisible(id);if(!e || !isRule(e.entity))return false;await s.removeVisible(id,e.revision);return true;}catch{return false;}}
}
