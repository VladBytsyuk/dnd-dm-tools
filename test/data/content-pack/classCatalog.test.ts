// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { V2Database } from "src/data/content-pack/database";
import { ContentPackService } from "src/data/content-pack/service";
import { PackClassRepository } from "src/data/repositories/PackClassRepository";
import { applyFullViewModel, toFullViewModel } from "src/ui/design-system/adapters";

it("edits and republishes a class and subclass with full IDs and progression", async () => {
    const files = new Map<string, Uint8Array>();
    const storage = { read: async (p:string) => files.get(p)?.slice(), write: async (p:string,b:Uint8Array) => { files.set(p,b.slice()); }, remove: async (p:string) => { files.delete(p); }, list: async (p:string) => [...files.keys()].filter(k => p ? k.startsWith(`${p}/`) && !k.slice(p.length+1).includes('/') : !k.includes('/')) };
    const SQL = await initSqlJs(); const schema = readFileSync("docs/v2/schemas/database-v2.sql", "utf8");
    const db = await V2Database.open(SQL, storage, schema); const service = new ContentPackService(db, storage);
    await service.createPack({ format:"dnd-dm-tools-pack", formatVersion:1, packId:"book", version:1, title:"Book", ruleset:"2024", dependencies:[] });
    const base = { entityId:"book:mage", kind:"class" as const, name:{en:"Mage"}, data:{dice:"к8", content:"", progression:{columns:[],levels:[{level:0,proficiencyBonus:0,features:[],values:{}}]}} };
    const sub = { entityId:"book:sub", kind:"subclass" as const, name:{ru:"Подкласс"}, data:{dice:"к8",parentId:"book:mage",archetypeType:{name:"",order:0}} };
    await service.edit(base); await service.edit(sub);
    const repo = new PackClassRepository(async()=>service); await repo.initialize();
    await service.createPack({ format:"dnd-dm-tools-pack", formatVersion:1, packId:"other", version:1, title:"Other", ruleset:"2024", dependencies:[] });
    await service.edit({ ...base, entityId:"other:mage" });
    await service.edit({ ...sub, entityId:"other:sub", data:{ ...sub.data, parentId:"other:mage" } });
    expect((await repo.getFullItemByUrl("book:mage"))?.archetypes?.map(item => item.url)).toEqual(["book:sub"]);
    expect((await repo.getFullItemByUrl("other:mage"))?.archetypes?.map(item => item.url)).toEqual(["other:sub"]);
    const card = (await repo.getFullItemByUrl("book:sub"))!; const draft = toFullViewModel("classes", card) as any; draft.dice="к10";
    expect(draft.associatedContent).toBeUndefined();
    draft.associatedContent = { html: "" };
    expect((await repo.putItem(applyFullViewModel("classes",card,draft) as typeof card,{originalUrl:card.url})).ok).toBe(true);
    await service.save("book","classes"); const bytes=await service.exportPack("book");
    const files2 = new Map<string,Uint8Array>(); const storage2={...storage,read:async(p:string)=>files2.get(p)?.slice(),write:async(p:string,b:Uint8Array)=>{files2.set(p,b.slice());},remove:async(p:string)=>{files2.delete(p);},list:async(p:string)=>[...files2.keys()].filter(k=>p?k.startsWith(`${p}/`)&&!k.slice(p.length+1).includes('/'):!k.includes('/'))};
    const db2=await V2Database.open(SQL,storage2,schema); const clean=new ContentPackService(db2,storage2); await clean.importPack(bytes);
    expect(clean.get("book:mage")?.entity).toEqual(base); expect(clean.get("book:sub")?.entity).toEqual({...sub,data:{...sub.data,dice:"к10",content:""}});
    await service.setCatalog("2014"); expect(await repo.getAllSmallItems()).toEqual([]); repo.dispose(); await db2.close(); await db.close();
});
