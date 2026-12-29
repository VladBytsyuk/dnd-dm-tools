// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import DB from "src/data/database/DB";
import { McpEntities, type McpRepository } from "src/data/mcp/McpEntities";
import { MCP_REFERENCE_KINDS, mcpEntitySchemas, mcpEntityTemplates } from "src/data/mcp/McpEntitySchemas";
import { createBestiaryRepository, createSpellbookRepository, createRacesRepository } from "src/data/repositories/factories";
import { createDefaultMediaState } from "src/domain/models/media/MediaState";
import { createMcpPersistence } from "src/data/mcp/McpPersistence";
import initSqlJs from "sql.js";
import { V2Database } from "src/data/content-pack/database";
import { ContentPackService } from "src/data/content-pack/service";
import { PackSpellbookRepository } from "src/data/repositories/PackSpellbookRepository";
import { PackBestiaryRepository } from "src/data/repositories/PackBestiaryRepository";
import { PackWeaponRepository } from "src/data/repositories/PackWeaponRepository";
import { PackArmorRepository } from "src/data/repositories/PackArmorRepository";
import { PackEquipmentRepository } from "src/data/repositories/PackEquipmentRepository";
import { PackArtifactRepository } from "src/data/repositories/PackArtifactRepository";
import { PackBackgroundRepository } from "src/data/repositories/PackBackgroundRepository";
import { PackFeatRepository } from "src/data/repositories/PackFeatRepository";
import { PackRaceRepository } from "src/data/repositories/PackRaceRepository";
import { mockManifest } from "../../__mocks__/data";

const wasm = readFileSync(resolve("node_modules/sql.js/dist/sql-wasm.wasm"));
async function fixture() {
    const adapter = { exists: async () => false, readBinary: async () => wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength), writeBinary: async () => undefined };
    const db = new DB({ vault: { configDir: ".obsidian", adapter } } as any, mockManifest);
    vi.spyOn(db as any, "createSeedOrchestrator").mockReturnValue({ seedAll: async () => undefined });
    await db.initialize();
    return db;
}

describe("MCP storage review regressions", () => {
    it("prepares a pack update with its full ID and the server's revision", async () => {
        const card = { ...structuredClone(mcpEntityTemplates.spellbook), url: "book:spark", origin: "pack", packRevision: "server-revision" };
        const repository = { getAllSmallItems: async () => [card], getFullItemByUrl: async () => card, putItem: async () => ({ ok: true }) } as any;
        const gateway = new McpEntities({ repositories: { spellbook: repository } as any, getMediaState: createDefaultMediaState, updateMedia: async () => undefined });
        const read = await gateway.getEntity("spellbook", card.url);
        const update = await gateway.prepareUpdate("spellbook", card.url, { ...card, packRevision: "forged" }, read.revision);
        expect(update.url).toBe("book:spark");
        expect(update.data.packRevision).toBe("server-revision");
        expect(update.data.origin).toBe("pack");
    });
    it("writes and undoes pack cards with their operation journal in the same V2 snapshot", async () => {
        const db = await fixture();
        const files = new Map<string, Uint8Array>();
        const storage = { read: async (p:string) => files.get(p)?.slice(), write: async (p:string,b:Uint8Array) => { files.set(p,b.slice()); }, remove: async (p:string) => { files.delete(p); }, list: async (p:string) => [...files.keys()].filter(k => p ? k.startsWith(`${p}/`) && !k.slice(p.length+1).includes('/') : !k.includes('/')) };
        const v2 = await V2Database.open(await initSqlJs(), storage, readFileSync("docs/v2/schemas/database-v2.sql", "utf8"));
        try {
            const service = new ContentPackService(v2, storage);
            await service.createPack({ format:"dnd-dm-tools-pack", formatVersion:1, packId:"book", version:1, title:"Book", ruleset:"2024", dependencies:[] });
            await service.setCatalog("2024");
            const repo = new PackSpellbookRepository(async () => service);
            const dependencies = { repositories: { spellbook: repo } as any, getMediaState: createDefaultMediaState, updateMedia: async () => undefined };
            const persistence = createMcpPersistence(db, dependencies, () => {}, callback => callback(), async () => service);
            const gateway = new McpEntities({ ...dependencies, ...persistence });
            const get = async () => service;
            const repos = { bestiary: new PackBestiaryRepository(get), spellbook: repo, arsenal: new PackWeaponRepository(get), armory: new PackArmorRepository(get), equipment: new PackEquipmentRepository(get), artifactory: new PackArtifactRepository(get), backgrounds: new PackBackgroundRepository(get), feats: new PackFeatRepository(get), races: new PackRaceRepository(get) };
            const allGateway = new McpEntities({ ...dependencies, repositories: repos as any, ...persistence });
            await expect(persistence.atomic!(async () => {}, ["spellbook", "track"])).rejects.toThrow("Нельзя объединять");
            await expect(persistence.atomic!(async scope => {
                const parent = { ...structuredClone(mcpEntityTemplates.races), url: "book:parent", subraces: [{ ...structuredClone(mcpEntityTemplates.races), url: "book:child" }] };
                await scope.repositories.races.putItem(parent as never);
            }, ["races"])).rejects.toThrow("Изменение вложенных подрас");
            expect(service.get("book:parent")).toBeUndefined();
            for (const kind of MCP_REFERENCE_KINDS) {
                const card = { ...structuredClone(mcpEntityTemplates[kind]), url: `book:${kind}` } as any;
                const result = await (repos[kind] as any).putItem(card);
                expect(result, kind).toEqual({ ok: true });
                const read = await allGateway.getEntity(kind, card.url);
                const update = await allGateway.prepareUpdate(kind, card.url, read.data, read.revision);
                expect(update.url).toBe(card.url);
                await allGateway.beginOperation(`update-${kind}`, `update-${kind}`);
                await allGateway.commitOperation(`update-${kind}`, [update]);
                expect((await allGateway.getOperation(`update-${kind}`)).status).toBe("succeeded");
            }
            const data = { ...structuredClone(mcpEntityTemplates.spellbook), url: "book:spark", name: { rus: "Искра", eng: "Spark" } };
            const created = await gateway.prepareCreate("spellbook", data);
            await gateway.beginOperation("create", "create"); await gateway.commitOperation("create", [created]);
            expect((await repo.getFullItemByUrl("book:spark"))?.name.rus).toBe("Искра");
            expect((await gateway.getOperation("create", true)).status).toBe("succeeded");
            const read = await gateway.getEntity("spellbook", "book:spark");
            const updated = await gateway.prepareUpdate("spellbook", "book:spark", { ...read.data, description: "changed" }, read.revision);
            await gateway.beginOperation("update", "update"); await gateway.commitOperation("update", [updated]);
            expect((await repo.getFullItemByUrl("book:spark"))?.description).toBe("changed");
            const undo = await gateway.prepareUndo("update");
            await gateway.beginOperation("undo", "undo"); await gateway.commitOperation("undo", undo);
            expect((await repo.getFullItemByUrl("book:spark"))?.description).toBe("");
            // A failed snapshot cannot publish either its data or its operation journal.
            await expect(service.atomic(async (scope, sql) => {
                const current = scope.getVisible("book:spark")!;
                await scope.editVisible({ ...current.entity, name: { ru: "Не сохранять" } }, current.revision);
                sql.run("INSERT INTO mcp_operations(operation_id, created_at, data) VALUES ('rollback', 1, '{}')");
                throw new Error("rollback");
            })).rejects.toThrow("rollback");
            expect((await repo.getFullItemByUrl("book:spark"))?.name.rus).toBe("Искра");
            expect(service.readSnapshot(sql => sql.exec("SELECT operation_id FROM mcp_operations WHERE operation_id='rollback'").length)).toBe(0);
            const second = await gateway.prepareCreate("spellbook", { ...data, url: "book:second" });
            await gateway.beginOperation("create-second", "create-second"); await gateway.commitOperation("create-second", [second]);
            const undoCreate = await gateway.prepareUndo("create-second");
            await gateway.beginOperation("undo-create", "undo-create"); await gateway.commitOperation("undo-create", undoCreate);
            expect(await repo.getFullItemByUrl("book:second")).toBeNull();
            await service.setPackEnabled("book", false);
            const blocked = await gateway.prepareCreate("spellbook", { ...data, url: "book:disabled" });
            await gateway.beginOperation("disabled", "disabled");
            await expect(gateway.commitOperation("disabled", [blocked])).rejects.toThrow();
            expect(service.get("book:disabled")).toBeUndefined();
        } finally { await v2.close(); await db.dispose(); }
    });
    it.each(MCP_REFERENCE_KINDS)("accepts existing blank source metadata for %s", (kind) => {
        const data = { ...structuredClone(mcpEntityTemplates[kind]), source: { name: "", shortName: "", group: { name: "", shortName: "" } } };
        expect(mcpEntitySchemas[kind].safeParse(data).success).toBe(true);
        expect(mcpEntitySchemas[kind].safeParse({ ...data, source: { ...data.source, unexpected: "SQL" } }).success).toBe(false);
    });

    it.each(["bestiary", "spellbook", "races"] as const)("returns the persisted canonical full %s on first read", async (kind) => {
        const db = await fixture();
        try {
            const data = { ...structuredClone(mcpEntityTemplates[kind]), url: kind === "spellbook" ? "/spells/cold" : `/${kind}/cold` };
            if (kind !== "races") (data as any).id = 9001;
            const service = { getFullItem: vi.fn(async () => ({ ok: true, value: data })), getRaceTree: vi.fn(async () => ({ ok: true, value: data })) } as any;
            const repo = kind === "bestiary" ? createBestiaryRepository(db, { ttgService: service }) : kind === "spellbook" ? createSpellbookRepository(db, { ttgService: service }) : createRacesRepository(db, { ttgService: service });
            const smallDao = kind === "bestiary" ? db.smallMonsterDao : kind === "spellbook" ? db.smallSpellDao : db.smallRaceDao;
            await db.transaction(async () => { await (smallDao as any).createItem(data); });
            const gateway = new McpEntities({ repositories: { [kind]: repo } as Record<string, McpRepository> as any, getMediaState: createDefaultMediaState, updateMedia: async () => undefined });
            const first = await gateway.getEntity(kind, data.url);
            const second = await gateway.getEntity(kind, data.url);
            expect(first.revision).toBe(second.revision);
            expect(first.data).toEqual(second.data);
            if (kind !== "races") expect(first.data.id).not.toBe(9001);
            expect(service[kind === "races" ? "getRaceTree" : "getFullItem"]).toHaveBeenCalledOnce();
        } finally { await db.dispose(); }
    });

    it("propagates a full-entity cache persistence failure instead of returning an unsaved card", async () => {
        const db = await fixture();
        try {
            const data = structuredClone(mcpEntityTemplates.spellbook);
            const repo = createSpellbookRepository(db, { ttgService: { getFullItem: async () => ({ ok: true, value: data }) } as any });
            vi.spyOn(db.fullSpellDao, "createItem").mockRejectedValueOnce(new Error("Disk full"));
            await expect(repo.getFullItemByUrl(data.url)).rejects.toThrow("Disk full");
            expect(await db.fullSpellDao.readItemByUrl(data.url)).toBeNull();
        } finally { await db.dispose(); }
    });
});
