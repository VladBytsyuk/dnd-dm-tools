import { expect, it, vi } from "vitest";
import { PackBestiaryRepository } from "src/data/repositories/PackBestiaryRepository";
import type { PackEntity } from "src/domain/content-pack/schemas";

it("projects complete monster IDs, filters and preserves separate action references", async () => {
    const monster: Extract<PackEntity, { kind: "monster" }> = { entityId: "book:goblin", kind: "monster", name: { ru: "Гоблин" }, data: {
        type: { name: "гуманоид", order: 0 }, challengeRating: "1/4", images: [], damageImmunities: ["яд", ""],
        actions: [{ name: "Удар", value: 0, entityId: "spells:spark", weaponId: "gear:sword" }],
    } };
    const service = { subscribe: vi.fn(() => () => {}), list: vi.fn(() => [monster]), getVisible: vi.fn(() => ({ entity: monster, revision: "rev" })),
        editVisible: vi.fn(async () => {}), favoriteIds: () => [] };
    const repo = new PackBestiaryRepository(async () => service as never); await repo.initialize();
    const item = (await repo.getFullItemByUrl("book:goblin"))!;
    expect(item.actions?.[0]).toMatchObject({ entityUrl: "spells:spark", weaponUrl: "gear:sword", value: 0 });
    expect((await repo.putItem(item, { originalUrl: item.url })).ok).toBe(true);
    expect(service.editVisible).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ actions: monster.data.actions, damageImmunities: ["яд", ""] }) }), "rev");
    await repo.getFilteredSmallItems("gob", { sources: [], types: ["гуманоид"], challengeRatings: ["1/4"], damageImmunities: ["яд"] });
    expect(service.list).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "monster", monsterTypes: ["гуманоид"], challengeRatings: ["1/4"], damageImmunities: ["яд"] }));
    repo.dispose();
});

it("imports, edits and republishes a monster through SQLite", async () => {
    const { readFileSync } = await import("node:fs");
    const { default: initSqlJs } = await import("sql.js");
    const { V2Database } = await import("src/data/content-pack/database");
    const { ContentPackService } = await import("src/data/content-pack/service");
    const { writePack } = await import("src/domain/content-pack");
    class Storage {
        files = new Map<string, Uint8Array>();
        async read(path: string) { return this.files.get(path)?.slice(); }
        async write(path: string, bytes: Uint8Array) { this.files.set(path, bytes.slice()); }
        async remove(path: string) { this.files.delete(path); }
        async list(path: string) { const prefix = path ? `${path}/` : ""; return [...this.files.keys()].filter(v => v.startsWith(prefix) && !v.slice(prefix.length).includes("/")); }
    }
    const SQL = await initSqlJs(); const schema = readFileSync("docs/v2/schemas/database-v2.sql", "utf8");
    const storage = new Storage(); const db = await V2Database.open(SQL, storage, schema); const service = new ContentPackService(db, storage);
    const manifest = { format: "dnd-dm-tools-pack" as const, formatVersion: 1 as const, packId: "book", version: 1, title: "Book", ruleset: "2024" as const, dependencies: [] };
    const entity: Extract<PackEntity, { kind: "monster" }> = { entityId: "book:goblin", kind: "monster", name: { ru: "Гоблин", en: "Goblin" }, data: { type: "гуманоид", challengeRating: "1/4", images: [], damageImmunities: ["яд", "яд"], hits: { average: 0 }, actions: [] } };
    const chunks: Uint8Array[] = []; await writePack({ manifest, entities: [entity], assets: new Map() }, { async write(chunk) { chunks.push(chunk); } });
    const input = Uint8Array.from(Buffer.concat(chunks)); await service.importPack(input);
    const repo = new PackBestiaryRepository(async () => service); await repo.initialize();
    expect((await repo.getFilteredSmallItems("gob", { types: ["гуманоид"], challengeRatings: ["1/4"], sources: [], damageImmunities: ["яд"] })).map(v => v.url)).toEqual([entity.entityId]);
    const full = (await repo.getFullItemByUrl(entity.entityId))!; full.description = "Изменено";
    expect(await repo.putItem(full, { originalUrl: full.url })).toEqual({ ok: true });
    await service.save("book", "monster-edit"); const exported = await service.exportPack("book");
    const cleanStorage = new Storage(); const cleanDb = await V2Database.open(SQL, cleanStorage, schema); const clean = new ContentPackService(cleanDb, cleanStorage);
    await clean.importPack(exported); expect(clean.get(entity.entityId)?.entity).toEqual({ ...entity, data: { ...entity.data, description: "Изменено" } });
    let changes = 0; repo.subscribeExternalChanges(() => changes++);
    await service.setCatalog("2014"); expect(await repo.getAllSmallItems()).toEqual([]);
    await service.setCatalog("2024", "book", false); expect(await repo.getFullItemByUrl(entity.entityId)).toBeNull(); expect(changes).toBeGreaterThanOrEqual(2);
    repo.dispose(); await cleanDb.close(); await db.close();
});
