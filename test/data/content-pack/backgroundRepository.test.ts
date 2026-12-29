// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { V2Database } from "src/data/content-pack/database";
import { ContentPackService } from "src/data/content-pack/service";
import { PackBackgroundRepository } from "src/data/repositories/PackBackgroundRepository";
import { byteArraySource, writePack } from "src/domain/content-pack";
import type { PackEntity, PackManifest } from "src/domain/content-pack";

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
async function encode(entity: PackEntity) { const chunks: Uint8Array[] = []; await writePack({ manifest, entities: [entity], assets: new Map() }, { async write(chunk) { chunks.push(chunk); } }); return Uint8Array.from(Buffer.concat(chunks)); }
it("reads, edits, filters and publishes a background through the pack catalog", async () => {
    const entity: Extract<PackEntity, {kind:"background"}> = { entityId: "book:history", kind: "background", name: { en: "History" }, source: { name: "Book", code: "BK", pages: "1", homebrew: false }, data: { skills: ["A", "A"], equipments: [""], toolOwnership: "", startGold: 0, description: "", homebrew: false, associatedMarkdown: "", personalizationTables: [{ type: "", name: "", formula: "", thead: [], tbody: [[], [""]] }] } };
    const db = await V2Database.open(SQL, new Storage(), schema); const service = new ContentPackService(db, new Storage());
    await service.importPack(await encode(entity)); const repo = new PackBackgroundRepository(async () => service); await repo.initialize();
    expect((await repo.getFilteredSmallItems("history", { sources: ["BK*"] })).map(x => x.url)).toEqual([entity.entityId]);
    const current = (await repo.getFullItemByUrl(entity.entityId))!; expect(current.associatedHtml).toBe("");
    expect((await repo.putItem({ ...current, startGold: 1 }, { originalUrl: current.url })).ok).toBe(true);
    await service.save("book", "edit"); const exported = await service.exportPack("book");
    const cleanStorage = new Storage(); const cleanDb = await V2Database.open(SQL, cleanStorage, schema); const clean = new ContentPackService(cleanDb, cleanStorage);
    await clean.importPack(exported); expect(clean.get(entity.entityId)?.entity).toEqual({ ...entity, data: { ...entity.data, startGold: 1 } });
    await service.setCatalog("2014"); expect(await repo.getAllSmallItems()).toEqual([]); repo.dispose(); await cleanDb.close(); await db.close();
});
