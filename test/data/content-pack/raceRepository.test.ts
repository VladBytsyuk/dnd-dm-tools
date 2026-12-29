// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { V2Database } from "src/data/content-pack/database";
import { ContentPackService } from "src/data/content-pack/service";
import { PackRaceRepository } from "src/data/repositories/PackRaceRepository";
import { writePack, type PackEntity, type PackManifest } from "src/domain/content-pack";

class Storage {
    files = new Map<string, Uint8Array>();
    async read(path: string) { return this.files.get(path)?.slice(); }
    async write(path: string, bytes: Uint8Array) { this.files.set(path, bytes.slice()); }
    async remove(path: string) { this.files.delete(path); }
    async list(path: string) { const p = path ? `${path}/` : ""; return [...this.files.keys()].filter(k => k.startsWith(p) && !k.slice(p.length).includes("/")); }
}
const SQL = await initSqlJs();
const schema = readFileSync(new URL("../../../docs/v2/schemas/database-v2.sql", import.meta.url), "utf8");
const manifest: PackManifest = { format: "dnd-dm-tools-pack", formatVersion: 1, packId: "book", title: "Book", ruleset: "2024", version: 1, dependencies: [] };
async function encode(entities: PackEntity[]) { const chunks: Uint8Array[] = []; await writePack({ manifest, entities, assets: new Map() }, { async write(chunk) { chunks.push(chunk); } }); return Uint8Array.from(Buffer.concat(chunks)); }
it("filters, edits and exports races and resolves the subrace by full ID", async () => {
    const data = { type: { name: "Humanoid", order: 0 }, abilities: [{ key: "DEXTERITY", name: "Dex", shortName: "DX", value: 0 }], size: "", description: "", speed: [{ value: 0 }], skills: [{ name: "", description: "" }] };
    const race: Extract<PackEntity, {kind:"race"}> = { entityId: "book:elf", kind: "race", name: { en: "Elf", ru:"Эльф" }, source: {name:"Book",code:"BK"}, data };
    const child: Extract<PackEntity, {kind:"subrace"}> = { entityId: "book:wood", kind: "subrace", name: { en: "Wood elf" }, source: {name:"Book",code:"BK"}, data: { ...data, parentId: "book:elf", additionalSections: [] } };
    const storage = new Storage(); const db = await V2Database.open(SQL, storage, schema); const service = new ContentPackService(db, storage);
    await service.importPack(await encode([race, child])); const repo = new PackRaceRepository(async () => service); await repo.initialize();
    expect((await repo.getFilteredSmallItems("эльф", { abilities: ["DEXTERITY"], types: ["Humanoid"], sources: ["BK*"] })).map(i => i.url)).toEqual([race.entityId]);
    const current = (await repo.getFullItemByUrl(race.entityId))!; expect(current.subraces?.map(i => i.url)).toEqual([child.entityId]);
    const subrace = (await repo.getFullItemByUrl(child.entityId))!; expect(subrace.parentId).toBe(race.entityId);
    expect((await repo.putItem({ ...subrace, size: "Small" }, { originalUrl: child.entityId })).ok).toBe(true);
    await service.save("book", "edit"); const exported = await service.exportPack("book");
    const cleanStorage = new Storage(); const cleanDb = await V2Database.open(SQL, cleanStorage, schema); const clean = new ContentPackService(cleanDb, cleanStorage);
    await clean.importPack(exported); expect(clean.get(child.entityId)?.entity).toEqual({ ...child, data: { ...child.data, size: "Small" } });
    repo.dispose(); await cleanDb.close(); await db.close();
});
