// @vitest-environment node
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { V2Database } from "../../../src/data/content-pack/database";
import { ContentPackService, PackDeletionConflict, PackFileUnavailable } from "../../../src/data/content-pack/service";
import type { PackStorage } from "../../../src/data/content-pack/storage";
import { byteArraySource, openPack, writePack } from "../../../src/domain/content-pack";
import type { PackEntity, PackManifest } from "../../../src/domain/content-pack";

const schema = readFileSync(new URL("../../../docs/v2/schemas/database-v2.sql", import.meta.url), "utf8");
const SQL = await initSqlJs();
const signal = () => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    return { wait, release };
};

class MemoryStorage implements PackStorage {
    files = new Map<string, Uint8Array>();
    beforeWrite?: (path: string, bytes: Uint8Array) => Promise<void>;
    afterWrite?: (path: string) => Promise<void>;
    confirm?: (path: string) => Promise<void>;

    async read(path: string) { return this.files.get(path)?.slice(); }
    async write(path: string, bytes: Uint8Array) {
        await this.beforeWrite?.(path, bytes);
        this.files.set(path, bytes.slice());
        await this.afterWrite?.(path);
    }
    async remove(path: string) { this.files.delete(path); }
    async list(path: string) {
        const prefix = path ? `${path}/` : "";
        return Array.from(this.files.keys()).filter(file => file.startsWith(prefix) && !file.slice(prefix.length).includes("/"));
    }
}

async function open(storage = new MemoryStorage()) {
    const db = await V2Database.open(SQL, storage, schema);
    return { storage, db, service: new ContentPackService(db, storage) };
}

function manifest(packId: string, ruleset: PackManifest["ruleset"] = "2024", dependencies: string[] = []): PackManifest {
    return {
        format: "dnd-dm-tools-pack", formatVersion: 1, packId, ruleset, version: 1, title: packId,
        description: "", license: "CC0", dependencies: dependencies.map(packId => ({ packId, title: packId })),
    };
}

async function encode(header: PackManifest, entities: PackEntity[], bytes = new Map<string, Uint8Array>()): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    await writePack({ manifest: header, entities, assets: new Map(Array.from(bytes, ([id, raw]) => [id, byteArraySource(raw)])) },
        { async write(chunk) { chunks.push(chunk); } });
    return Uint8Array.from(Buffer.concat(chunks));
}

const spell = (packId: string): Extract<PackEntity, { kind: "spell" }> => ({
    entityId: `${packId}:spark`, kind: "spell", name: { ru: "Искра", en: "Spark" },
    source: { name: "Книга", code: "BK", pages: "7–8", group: { name: "", code: "" }, homebrew: false },
    data: {
        level: 0, school: "Эвокация", additionalType: "", components: { v: false, s: true, m: "" },
        time: "", range: "30 футов", duration: "Мгновенно", concentration: false, ritual: true,
        description: "Первая строка.\r\n\r\nВторая строка.", upper: "",
    },
});
const note = (packId: string, markdown: string): Extract<PackEntity, { kind: "note" }> =>
    ({ entityId: `${packId}:note`, kind: "note", name: { ru: "Заметка" }, data: { markdown } });

async function basic() {
    const env = await open();
    const original = await encode(manifest("story"), [spell("story"), note("story", "")]);
    await env.service.importPack(original);
    return { ...env, original };
}

function changeSpell(service: ContentPackService, level: number) {
    const current = service.get("story:spark")!;
    const entity = current.entity as ReturnType<typeof spell>;
    return service.edit({ ...entity, data: { ...entity.data, level } }, current.revision);
}

describe("SQLite v2 content packs", () => {
    it("cleans deleted pack artifacts after restart while retaining the backup generation", async () => {
        const { db, service, storage } = await open();
        await service.importPack(await encode(manifest("story"), [note("story", "saved")]));
        const artifact = [...storage.files.keys()].find(path => path.startsWith("packs/story/"))!;
        await service.edit(note("story", "second"));
        await service.save("story", "second");
        const asset: PackEntity = { entityId: "story:audio", kind: "asset", name: { ru: "Аудио" }, data: { fileName: "a.mp3", mediaType: "audio/mpeg", byteLength: 2 } };
        await service.edit(asset, undefined, Uint8Array.of(1, 2));
        const draftAssetPath = [...storage.files.keys()].find(path => path.startsWith("draft-assets/story/"))!;
        await service.discardChanges("story");
        const other = await encode(manifest("other"), [note("other", "keep")]);
        await service.importPack(other);
        await service.deletePack("story");
        expect(storage.files.has(artifact)).toBe(true);
        await db.close();
        const reopened = await open(storage);
        await reopened.service.cleanupDeletedPacks();
        expect(storage.files.has(artifact)).toBe(false);
        expect(storage.files.has(draftAssetPath)).toBe(false);
        expect([...storage.files.keys()].some(path => path.startsWith("packs/story/"))).toBe(false);
        expect(await reopened.service.exportPack("other")).toEqual(other);
        expect([...storage.files.keys()].filter(path => path.startsWith("cleanup/"))).toEqual([]);
        await reopened.db.close();
        const latest = [...storage.files.keys()].filter(path => /^database\./.test(path))
            .sort((a, b) => Number(b.split(".")[1]) - Number(a.split(".")[1]))[0];
        storage.files.set(latest, Uint8Array.of(0));
        const fallback = await open(storage);
        expect(fallback.service.packs().map(pack => pack.manifest.packId)).toEqual(["other"]);
        expect(await fallback.service.exportPack("other")).toEqual(other);
        await fallback.db.close();
    });

    it("retains artifacts for a reinstalled pack when retrying deletion cleanup", async () => {
        const { db, service, storage } = await open();
        const bytes = await encode(manifest("story"), [note("story", "saved")]);
        await service.importPack(bytes);
        await service.deletePack("story");
        await service.importPack(bytes);
        await db.close();
        const reopened = await open(storage);
        await reopened.service.cleanupDeletedPacks();
        expect(await reopened.service.exportPack("story")).toEqual(bytes);
        expect([...storage.files.keys()].filter(path => path.startsWith("packs/story/"))).toHaveLength(1);
        await reopened.db.close();
    });

    it("drains an active export before closing and cleaning a deleted pack", async () => {
        const { db, service, storage } = await open();
        const original = await encode(manifest("story"), [note("story", "saved")]);
        await service.importPack(original);
        const read = storage.read.bind(storage), started = signal(), release = signal();
        storage.read = async path => {
            if (path.startsWith("packs/story/")) { started.release(); await release.wait; }
            return read(path);
        };
        const exporting = service.exportPack("story");
        await started.wait;
        await service.deletePack("story");
        let closed = false;
        const closing = service.close().then(() => { closed = true; });
        await Promise.resolve();
        expect(closed).toBe(false);
        await expect(service.exportPack("story")).rejects.toThrow("закрывается");
        release.release();
        expect(await exporting).toEqual(original);
        await closing;
        await db.close();
        storage.read = read;
        const reopened = await open(storage);
        await reopened.service.cleanupDeletedPacks();
        expect([...storage.files.keys()].some(path => path.startsWith("packs/story/"))).toBe(false);
        await reopened.db.close();
    });

    it.each(["save", "delete"] as const)("drains an in-flight %s artifact write on close", async action => {
        const { db, service, storage } = await open();
        await service.importPack(await encode(manifest("story"), [note("story", "saved")]));
        if (action === "save") await service.edit(note("story", "edited"));
        const started = signal(), release = signal();
        storage.beforeWrite = async path => {
            if (action === "save" ? path.endsWith(".dndpack") : path.startsWith("cleanup/")) {
                started.release(); await release.wait;
            }
        };
        const operation = action === "save" ? service.save("story", "save") : service.deletePack("story");
        await started.wait;
        let closed = false;
        const closing = service.close().then(() => { closed = true; });
        await Promise.resolve();
        expect(closed).toBe(false);
        await expect(service.deletePack("story")).rejects.toThrow("закрывается");
        release.release();
        await operation;
        await closing;
        await db.close();
    });

    it("retries artifact cleanup after a storage failure", async () => {
        const { db, service, storage } = await open();
        await service.importPack(await encode(manifest("story"), [note("story", "saved")]));
        await service.deletePack("story");
        await db.close();
        const reopened = await open(storage);
        const remove = storage.remove.bind(storage);
        storage.remove = async path => {
            if (path.startsWith("packs/story/")) throw new Error("disk failure");
            await remove(path);
        };
        await reopened.service.cleanupDeletedPacks();
        expect([...storage.files.keys()].some(path => path.startsWith("cleanup/"))).toBe(true);
        storage.remove = remove;
        await reopened.service.cleanupDeletedPacks();
        expect([...storage.files.keys()].some(path => path.startsWith("cleanup/") || path.startsWith("packs/story/"))).toBe(false);
        await reopened.db.close();
    });

    it("keeps artifacts while an obsolete database generation cannot be removed", async () => {
        const { db, service, storage } = await open();
        await service.importPack(await encode(manifest("story"), [note("story", "saved")]));
        const artifact = [...storage.files.keys()].find(path => path.startsWith("packs/story/"))!;
        const remove = storage.remove.bind(storage);
        storage.remove = async path => { if (path.startsWith("database.")) throw new Error("disk failure"); await remove(path); };
        await service.deletePack("story");
        await db.close();
        const reopened = await open(storage);
        await reopened.service.cleanupDeletedPacks();
        expect(storage.files.has(artifact)).toBe(true);
        expect([...storage.files.keys()].some(path => path.startsWith("cleanup/"))).toBe(true);
        storage.remove = remove;
        await reopened.service.cleanupDeletedPacks();
        expect(storage.files.has(artifact)).toBe(false);
        await reopened.db.close();
    });
    it("checks unpublished link targets against the exported snapshot rather than the source draft", async () => {
        const { db, service } = await open();
        await service.importPack(await encode(manifest("story", "2024", ["library"]), [note("story", "[spell](dnd:library:spark)")]));
        await service.createPack(manifest("library"));
        await service.edit(spell("library"));
        await service.edit(note("story", "Локально ссылка удалена"));
        expect(service.unpublishedTargets("story")).toEqual([]);
        const snapshot = await service.exportPack("story");
        expect(await service.unpublishedTargetsInSnapshot("story", snapshot)).toEqual([expect.objectContaining({
            sourceId: "story:note", targetId: "library:spark", field: "data.markdown@1:1",
        })]);
        await service.save("library", "publish-library");
        expect(await service.unpublishedTargetsInSnapshot("story", snapshot)).toEqual([]);
        await db.close();
    });
    it("recognizes and repairs the current snapshot while preserving local edits", async () => {
        const { db, service, storage, original } = await basic();
        await changeSpell(service, 4);
        expect(service.isCurrentSnapshot("story", original)).toBe(true);
        expect(service.isCurrentSnapshot("story", Uint8Array.of(1))).toBe(false);
        const path = Array.from(storage.files.keys()).find(path => path.endsWith(".dndpack"))!;
        storage.files.delete(path);
        await service.importPack(original);
        expect(await service.exportPack("story")).toEqual(original);
        expect((service.get("story:spark")?.entity as ReturnType<typeof spell>).data.level).toBe(4);
        expect(service.packs().find(pack => pack.manifest.packId === "story")?.changes).toBe(1);
        await db.close();
    });
    it("reports links to entities that exist only in another pack's local changes", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("library"));
        await service.edit(spell("library"));
        await service.importPack(await encode(manifest("story", "2024", ["library"]), [note("story", "[spell](dnd:library:spark)")]));
        expect(service.unpublishedTargets("story")).toEqual([expect.objectContaining({
            sourceId: "story:note", targetId: "library:spark", field: "data.markdown@1:1",
        })]);
        await service.save("library", "publish");
        expect(service.unpublishedTargets("story")).toEqual([]);
        await db.close();
    });
    it("publishes an empty draft once and returns the receipt for a retry", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("empty"));
        const first = await service.save("empty", "first");
        expect(first.version).toBe(1);
        await service.edit(note("empty", "new"));
        expect(await service.save("empty", "first")).toEqual(first);
        expect(service.packs().find(pack => pack.manifest.packId === "empty")?.changes).toBe(1);
        await db.close();
    });

    it("keeps a draft after publication fails and rejects a stale first publication", async () => {
        const { db, service, storage } = await open();
        await service.createPack(manifest("draft"));
        await service.edit(note("draft", "before"));
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) throw new Error("disk full");
        };
        await expect(service.save("draft", "first")).rejects.toThrow("disk full");
        expect(service.packs().find(pack => pack.manifest.packId === "draft")?.published).toBe(false);
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) {
                storage.beforeWrite = undefined;
                await service.edit(note("draft", "concurrent"));
            }
        };
        await expect(service.save("draft", "second")).rejects.toThrow("изменился");
        expect((service.get("draft:note")?.entity as ReturnType<typeof note>).data.markdown).toBe("concurrent");
        expect((await service.save("draft", "third")).version).toBe(1);
        await db.close();
    });

    it("does not publish an old draft over a recreated pack with the same ID", async () => {
        const { db, service, storage } = await open();
        await service.createPack(manifest("draft"));
        await service.edit(note("draft", "old"));
        const started = signal(), release = signal();
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) { started.release(); await release.wait; }
        };
        const publishing = service.save("draft", "old-operation");
        await started.wait;
        await service.discardChanges("draft");
        await service.deletePack("draft");
        await service.createPack(manifest("draft"));
        await service.edit(note("draft", "new"));
        release.release();
        await expect(publishing).rejects.toThrow("изменился");
        expect((service.get("draft:note")?.entity as ReturnType<typeof note>).data.markdown).toBe("new");
        expect(service.packs().find(pack => pack.manifest.packId === "draft")?.published).toBe(false);
        await db.close();
    });

    it("rejects discarding a draft entity referenced by another pack", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("draft"));
        await service.edit(spell("draft"));
        await service.importPack(await encode(manifest("story", "2024", ["draft"]), [note("story", "[spell](dnd:draft:spark)")]));
        await expect(service.discardChanges("draft")).rejects.toBeInstanceOf(PackDeletionConflict);
        expect(service.get("draft:spark")).toBeDefined();
        await db.close();
    });

    it("blocks first publication of a draft deletion with incoming references and allows undo", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("draft"));
        await service.edit(spell("draft"));
        await service.remove("draft:spark");
        await service.importPack(await encode(manifest("story", "2024", ["draft"]), [note("story", "[spell](dnd:draft:spark)")]));
        await expect(service.save("draft", "blocked")).rejects.toBeInstanceOf(PackDeletionConflict);
        await service.undoDelete("draft:spark");
        expect((await service.save("draft", "after-undo")).version).toBe(1);
        await db.close();
    });
    it("creates a draft, keeps assets across restart and publishes its first version", async () => {
        const { db, service, storage } = await open();
        await service.createPack(manifest("draft"));
        expect(service.packs().find(pack => pack.manifest.packId === "draft")?.published).toBe(false);
        await expect(service.exportPack("draft")).rejects.toThrow("Сначала сохраните");
        const asset: PackEntity = { entityId: "draft:audio", kind: "asset", name: { ru: "Аудио" }, data: { fileName: "a.mp3", mediaType: "audio/mpeg", byteLength: 2 } };
        await service.edit(asset, undefined, Uint8Array.of(1, 2));
        await service.edit(note("draft", "test"));
        await db.close();
        const reopened = await open(storage);
        expect(await reopened.service.asset("draft:audio")).toEqual(Uint8Array.of(1, 2));
        expect((await reopened.service.save("draft", "first")).version).toBe(1);
        expect(reopened.service.packs().find(pack => pack.manifest.packId === "draft")?.published).toBe(true);
        expect((await openPack(byteArraySource(await reopened.service.exportPack("draft")))).manifest.version).toBe(1);
        await reopened.db.close();
    });
    it("manages editions, dependencies and draft snapshots across reopen", async () => {
        const { db, service, storage } = await open();
        const story = await encode(manifest("story", "2024", ["library"]), [note("story", "[spell](dnd:library:spark)")]);
        const library = await encode(manifest("library"), [spell("library")]);
        await service.importPack(story);
        expect(service.resolveLink("story:note", "library:spark").status).toBe("missing");
        await service.importPack(library);
        expect(service.resolveLink("story:note", "library:spark").status).toBe("available");
        await service.setCatalog("2024", "library", false);
        expect(service.resolveLink("story:note", "library:spark").status).toBe("disabled");
        await service.importPack(await encode(manifest("old", "2014"), []));
        await service.setCatalog("2014");
        expect(service.list()).toHaveLength(0);
        await service.setCatalog("2024");
        expect(service.packs().find(pack => pack.manifest.packId === "library")?.enabled).toBe(false);
        await service.edit(note("story", "changed"));
        expect(service.packs().find(pack => pack.manifest.packId === "story")?.changes).toBe(1);
        expect(await service.exportPack("story")).toEqual(story);
        await service.discardChanges("story");
        expect((service.get("story:note")?.entity as ReturnType<typeof note>).data.markdown).toContain("library:spark");
        await service.edit(note("story", "saved"));
        await service.save("story", "save-story");
        expect(await service.exportPack("story")).not.toEqual(story);
        await db.close();
        const reopened = await open(storage);
        expect(reopened.service.catalogRuleset()).toBe("2024");
        expect(reopened.service.packs().find(pack => pack.manifest.packId === "library")?.enabled).toBe(false);
        await reopened.service.setCatalog("2024", "library", true);
        expect(reopened.service.resolveLink("story:note", "library:spark").status).toBe("available");
        await reopened.service.deletePack("library");
        expect(reopened.service.resolveLink("story:note", "library:spark").status).toBe("missing");
        await reopened.db.close();
    });
    it("requires confirmation only for an eligible replacement and checks for newer local edits again", async () => {
        const { db, service, storage, original } = await basic();
        const updated = await encode({ ...manifest("story"), version: 2 }, [spell("story")]);
        const files = Array.from(storage.files.keys());
        await expect(service.importPack(updated)).rejects.toMatchObject({
            name: "PackReplacementConfirmationRequired",
            installedVersion: 1,
            incoming: expect.objectContaining({ packId: "story", version: 2 }),
        });
        expect(Array.from(storage.files.keys())).toEqual(files);
        expect(await service.exportPack("story")).toEqual(original);
        await changeSpell(service, 4);
        await expect(service.importPack(updated, { replace: true })).rejects.toThrow("локальные правки");
        expect(service.list({ levels: [4] })).toHaveLength(1);
        await service.save("story", "publish-edits");
        await expect(service.importPack(updated, { replace: true })).rejects.toThrow("более новой версии той же редакции");
        const otherEdition = await encode({ ...manifest("story", "2014"), version: 3 }, [spell("story")]);
        await expect(service.importPack(otherEdition)).rejects.toThrow("более новой версии той же редакции");
        const eligible = await encode({ ...manifest("story"), version: 3 }, [spell("story")]);
        await expect(service.importPack(eligible, { replace: true })).resolves.toMatchObject({ manifest: { version: 3 } });
        expect(await service.exportPack("story")).toEqual(eligible);

        const concurrent = await encode({ ...manifest("story"), version: 4 }, [spell("story")]);
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) await changeSpell(service, 5);
        };
        await expect(service.importPack(concurrent, { replace: true })).rejects.toThrow("локальные правки");
        expect(service.list({ levels: [5] })).toHaveLength(1);
        expect(await service.exportPack("story")).toEqual(eligible);
        await db.close();
    });

    it("blocks replacement while a link in another package can be restored by undoing deletion", async () => {
        const { db, service, original } = await basic();
        const linkedNote = note("outside", "\n[Искра](dnd:story:spark)");
        await service.importPack(await encode(manifest("outside", "2024", ["story"]), [linkedNote]));
        await service.setCatalog("2024", "outside", false);
        await service.remove(linkedNote.entityId);
        const replacement = await encode({ ...manifest("story"), version: 2 }, [note("story", "")]);

        await expect(service.importPack(replacement, { replace: true })).rejects.toMatchObject({
            uses: [{ sourceId: linkedNote.entityId, targetId: "story:spark", field: "data.markdown@2:1" }],
        });
        expect(await service.exportPack("story")).toEqual(original);
        await service.undoDelete(linkedNote.entityId);
        await expect(service.importPack(replacement, { replace: true })).rejects.toBeInstanceOf(PackDeletionConflict);
        await service.remove(linkedNote.entityId);
        await service.save("outside", "remove-source");
        await service.importPack(replacement, { replace: true });
        expect(service.get("story:spark")).toBeUndefined();
        expect(await service.exportPack("story")).toEqual(replacement);
        await db.close();
    });

    it("round trips all five kinds, lossless fields, SQL filters, media bytes and a new draft asset between two profiles", async () => {
        const { db, service, storage } = await open();
        const originalBytes = Uint8Array.of(0, 255, 9, 17, 0);
        const expectedNewBytes = Uint8Array.of(4, 19, 0, 235);
        const startingSpell = spell("story");
        startingSpell.data.classes = [
            { entityId: "classes:wizard", label: "", icon: "", class: "" },
            { entityId: "classes:bard", label: "Бард" },
            { entityId: "classes:wizard" },
        ];
        startingSpell.data.subclasses = [];
        const scene: PackEntity = {
            entityId: "story:scene", kind: "scene", name: { ru: "Сцена" },
            source: { name: "Книга", code: "BK", group: { name: "Кампании", code: "C" }, homebrew: true },
            data: { description: "", campaignName: "", trackId: "story:track", noteId: "story:note", encounterIds: ["fights:two", "fights:one"] },
        };
        const track: PackEntity = {
            entityId: "story:track", kind: "track", name: { en: "Forest" },
            data: { atmosphere: "", normalAudioId: "story:audio", loop: false },
        };
        const asset: PackEntity = {
            entityId: "story:audio", kind: "asset", name: { ru: "Лес" },
            data: { fileName: "forest.ogg", mediaType: "audio/ogg", byteLength: originalBytes.byteLength },
        };
        const startingNote = note("story", "Привет 🎵\r\n\r\n[Искра][spark]\r\n\r\n[spark]: dnd:story:spark\r\n\r\n![Лес](dnd:story:audio)");
        const header = manifest("story", "2024", ["classes", "fights"]);
        const original = await encode(header, [startingSpell, scene, startingNote, track, asset], new Map([["audio", originalBytes]]));
        const { diagnostics } = await service.importPack(original);
        expect(diagnostics.map(issue => issue.targetId)).toContain("classes:wizard");
        for (const entity of [startingSpell, scene, startingNote, track, asset]) expect(service.get(entity.entityId)?.entity).toEqual(entity);
        await service.importPack(await encode(manifest("other"), [spell("other")]));
        const legacy = spell("legacy");
        legacy.data.components = {};
        await service.importPack(await encode(manifest("legacy", "2014"), [legacy]));
        expect(service.list({ kind: "spell", levels: [0] }).map(entity => entity.entityId)).toEqual(["other:spark", "story:spark"]);
        await service.setCatalog("2014");
        expect(service.list({ kind: "spell" })).toEqual([legacy]);
        expect(service.get("story:spark")?.entity).toEqual(startingSpell);
        await service.setCatalog("2024", "other", false);
        expect(service.list({ kind: "spell", minLevel: 0, maxLevel: 0, classId: "classes:wizard" })).toEqual([startingSpell]);
        expect(service.resolve("other:spark").status).toBe("disabled");

        await changeSpell(service, 4);
        expect(service.list({ kind: "spell", maxLevel: 0 })).toEqual([]);
        expect(service.list({ kind: "spell", minLevel: 4 })[0]?.entityId).toBe("story:spark");
        const editedMarkdown = `${startingNote.data.markdown}\n\nОбновлено. ![Бой](dnd:story:battle)`;
        await service.edit(note("story", editedMarkdown), service.get("story:note")!.revision);
        const newAsset: PackEntity = {
            entityId: "story:battle", kind: "asset", name: { en: "Battle" },
            data: { fileName: "battle.wav", mediaType: "audio/wav", byteLength: expectedNewBytes.byteLength },
        };
        const vault = await mkdtemp(join(tmpdir(), "dnd-v2-vault-"));
        try {
            const sourcePath = join(vault, newAsset.data.fileName);
            await writeFile(sourcePath, expectedNewBytes);
            const input = await readFile(sourcePath);
            await service.edit(newAsset, undefined, input);
            await unlink(sourcePath);
            input.fill(0);
            await expect(readFile(sourcePath)).rejects.toMatchObject({ code: "ENOENT" });
        } finally {
            await rm(vault, { recursive: true, force: true });
        }
        const editedScene: PackEntity = { ...scene, data: { ...scene.data, description: "[Перейти к заметке](dnd:story:note)", campaignName: "Туманные земли" } };
        await service.edit(editedScene, service.get("story:scene")!.revision);
        const updatedTrack: PackEntity = { ...track, data: { ...track.data, combatAudioId: "story:battle" } };
        await service.edit(updatedTrack, service.get("story:track")!.revision);
        expect(await service.exportPack("story")).toEqual(original);
        const before = new Set(storage.files.keys());
        await db.close();

        const resumed = await open(storage);
        expect(resumed.service.list({ kind: "spell", levels: [4] })).toHaveLength(1);
        expect(await resumed.service.asset("story:battle")).toEqual(expectedNewBytes);
        expect(await resumed.service.exportPack("story")).toEqual(original);
        // Reimporting identical bytes leaves the local revision and the disabled flag intact.
        await resumed.service.importPack(original);
        expect(resumed.service.list({ kind: "spell", levels: [4] })).toHaveLength(1);
        expect(resumed.service.resolve("other:spark").status).toBe("disabled");
        const result = await resumed.service.save("story", "publish");
        expect(result.version).toBe(2);
        expect(await resumed.service.save("story", "publish")).toMatchObject(result);
        expect(await resumed.service.save("story", "no-changes")).toMatchObject(result);
        expect(resumed.db.read(sql => sql.exec("SELECT * FROM entity_changes"))).toEqual([]);
        expect(Array.from(before).filter(path => path.endsWith(".dndpack")).every(path => storage.files.has(path))).toBe(true);
        const exported = await resumed.service.exportPack("story");
        const reader = await openPack(byteArraySource(exported));
        expect(reader.manifest).toEqual({ ...header, version: 2 });
        await resumed.db.close();

        const fresh = await open();
        await fresh.service.importPack(exported);
        expect(fresh.service.get("story:spark")?.entity).toEqual({ ...startingSpell, data: { ...startingSpell.data, level: 4 } });
        expect(fresh.service.get("story:scene")?.entity).toEqual(editedScene);
        expect(fresh.service.get("story:note")?.entity).toEqual(note("story", editedMarkdown));
        expect(fresh.service.get("story:track")?.entity).toEqual(updatedTrack);
        expect(await fresh.service.asset("story:audio")).toEqual(originalBytes);
        expect(await fresh.service.asset("story:battle")).toEqual(expectedNewBytes);
        await fresh.db.close();
    });

    it("reports each Markdown occurrence from a disabled pack, then hides, undoes and physically deletes only at publication", async () => {
        const { db, service, original } = await basic();
        const target = service.get("story:spark")!;
        await service.importPack(await encode(manifest("outside", "2014", ["story"]), [
            note("outside", "[one](dnd:story:spark)\n\n[two][spell]\n\n[spell]: dnd:story:spark"),
        ]));
        await service.setCatalog("2014", "outside", false);
        await expect(service.remove("story:spark")).rejects.toMatchObject({
            uses: [
                { sourceId: "outside:note", sourceName: "Заметка", targetId: "story:spark", field: "data.markdown@1:1" },
                { sourceId: "outside:note", targetId: "story:spark", field: "data.markdown@3:1" },
            ],
        });
        expect(service.get("story:spark")).toEqual(target);
        await service.edit(note("outside", ""));
        await changeSpell(service, 2);
        await service.remove("story:spark");
        expect(service.resolve("story:spark").status).toBe("deleted");
        expect(db.read(sql => sql.exec("SELECT * FROM spells"))).not.toEqual([]);
        expect(await service.exportPack("story")).toEqual(original);
        await service.undoDelete("story:spark");
        expect(service.get("story:spark")?.entity.data).toMatchObject({ level: 2 });
        expect(db.read(sql => sql.exec("SELECT change_kind FROM entity_changes WHERE pack_id='story'")[0].values)).toEqual([["update"]]);
        await service.remove("story:spark");
        await service.save("story", "delete");
        expect(service.resolve("story:spark").status).toBe("missing");
        expect(db.read(sql => sql.exec("SELECT * FROM spells"))).toEqual([]);
        await db.close();
    });

    it("checks pending deletions before building and again after a different pack writes while it builds", async () => {
        const { db, service, storage, original } = await basic();
        await service.importPack(await encode(manifest("outside"), [note("outside", "")]));
        await service.setCatalog("2024", "outside", false);
        await service.remove("story:spark");
        await service.edit(note("outside", "[one](dnd:story:spark)"));
        let wrotePackage = false;
        storage.beforeWrite = async path => { if (path.endsWith(".dndpack")) wrotePackage = true; };
        await expect(service.save("story", "blocked-before")).rejects.toBeInstanceOf(PackDeletionConflict);
        expect(wrotePackage).toBe(false);
        await service.edit(note("outside", ""));

        const building = signal();
        const continueBuild = signal();
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) { building.release(); await continueBuild.wait; }
        };
        const saving = service.save("story", "blocked-after");
        await building.wait;
        await service.edit(note("outside", "\n[late](dnd:story:spark)"));
        continueBuild.release();
        await expect(saving).rejects.toMatchObject({
            uses: [{ sourceId: "outside:note", field: "data.markdown@2:1", targetId: "story:spark" }],
        });
        expect(await service.exportPack("story")).toEqual(original);
        await service.undoDelete("story:spark");
        expect(service.get("story:spark")?.entity).toEqual(spell("story"));
        await db.close();
    });

    it("keeps the SQLite queue through the final check and durable publication", async () => {
        const { db, service, storage } = await basic();
        await service.importPack(await encode(manifest("outside"), [note("outside", "")]));
        await service.remove("story:spark");

        const publishing = signal();
        const allowPublication = signal();
        const committed: string[] = [];
        let candidates = 0;
        storage.beforeWrite = async path => {
            if (path.endsWith(".sqlite") && ++candidates === 1) {
                publishing.release();
                await allowPublication.wait;
            }
        };
        const saving = service.save("story", "publish").then(result => { committed.push("save"); return result; });
        await publishing.wait;
        const editing = service.edit(note("outside", "[late](dnd:story:spark)")).then(() => committed.push("edit"));
        expect(service.resolve("story:spark").status).toBe("deleted");
        expect(service.get("outside:note")?.entity).toEqual(note("outside", ""));
        expect(candidates).toBe(1);
        allowPublication.release();
        await Promise.all([saving, editing]);
        expect(committed).toEqual(["save", "edit"]);
        expect(service.resolve("story:spark").status).toBe("missing");
        expect(service.get("outside:note")?.entity).toEqual(note("outside", "[late](dnd:story:spark)"));
        await db.close();
    });

    it("preserves a concurrent change to the same package and rejects the obsolete candidate", async () => {
        const { storage, service, original, db } = await basic();
        await changeSpell(service, 2);
        const building = signal();
        const continueBuild = signal();
        storage.beforeWrite = async path => {
            if (path.endsWith(".dndpack")) { building.release(); await continueBuild.wait; }
        };
        const saving = service.save("story", "old-input");
        await building.wait;
        await changeSpell(service, 3);
        continueBuild.release();
        await expect(saving).rejects.toThrow("Пакет изменился");
        expect(await service.exportPack("story")).toEqual(original);
        expect(service.list({ levels: [3] })).toHaveLength(1);
        storage.beforeWrite = undefined;
        expect((await service.save("story", "old-input")).version).toBe(2);
        await db.close();
    });

    it("keeps prior state on draft DB failure, torn candidate and failure publishing the pointer", async () => {
        const { db, service, storage, original } = await basic();
        storage.beforeWrite = async (path, bytes) => {
            if (!path.endsWith(".sqlite")) return;
            storage.files.set(path, bytes.slice(0, 100));
            throw new Error("DB write failure");
        };
        await expect(changeSpell(service, 5)).rejects.toThrow("DB write failure");
        expect(service.list({ levels: [0] })).toHaveLength(1);
        await db.close();
        const reopened = await open(storage);
        expect(reopened.service.list({ levels: [0] })).toHaveLength(1);
        storage.beforeWrite = undefined;
        await changeSpell(reopened.service, 5);
        storage.beforeWrite = async (path, bytes) => {
            if (!path.endsWith(".dndpack")) return;
            storage.files.set(path, bytes.slice(0, 100));
            throw new Error("package write failure");
        };
        await expect(reopened.service.save("story", "attempt")).rejects.toThrow("package write failure");
        storage.beforeWrite = async path => {
            if (path.endsWith(".sqlite")) throw new Error("pointer not persisted");
        };
        await expect(reopened.service.save("story", "attempt")).rejects.toThrow("pointer not persisted");
        await reopened.db.close();
        const again = await open(storage);
        expect(again.service.list({ levels: [5] })).toHaveLength(1);
        expect(await again.service.exportPack("story")).toEqual(original);
        storage.beforeWrite = undefined;
        expect((await again.service.save("story", "attempt")).version).toBe(2);
        await again.db.close();
    });

    it("reconciles an exception after the SQLite replacement and keeps an old receipt through another save and new edits", async () => {
        const { db, service, storage } = await basic();
        await changeSpell(service, 2);
        let confirms = 0;
        storage.confirm = async () => { confirms++; };
        storage.afterWrite = async path => {
            if (path.endsWith(".sqlite")) throw new Error("directory barrier interrupted");
        };
        const first = await service.save("story", "A");
        expect(confirms).toBe(1);
        expect(await service.save("story", "A")).toEqual(first);
        storage.afterWrite = undefined;
        await changeSpell(service, 3);
        const second = await service.save("story", "B");
        expect(second.version).toBe(3);
        await changeSpell(service, 4);
        expect(await service.save("story", "A")).toEqual(first);
        expect(service.list({ levels: [4] })).toHaveLength(1);
        expect((await openPack(byteArraySource(await service.exportPack("story")))).manifest.version).toBe(3);
        await db.close();
        const restarted = await open(storage);
        expect(await restarted.service.save("story", "A")).toEqual(first);
        expect(await restarted.service.save("story", "B")).toEqual(second);
        expect(restarted.service.list({ levels: [4] })).toHaveLength(1);
        expect(storage.files.has(first.path)).toBe(true);
        await restarted.db.close();
    });

    it("freezes writes when a selected SQLite generation cannot be confirmed, then reconciles the receipt after restart", async () => {
        const { db, service, storage } = await basic();
        await changeSpell(service, 6);
        storage.afterWrite = async path => {
            if (path.endsWith(".sqlite")) throw new Error("after replace");
        };
        storage.confirm = async () => { throw new Error("cannot sync directory"); };
        await expect(service.save("story", "interrupted")).rejects.toThrow("cannot sync directory");
        await expect(changeSpell(service, 7)).rejects.toThrow("unresolved");
        expect((await openPack(byteArraySource(await service.exportPack("story")))).manifest.version).toBe(2);
        await db.close();
        storage.afterWrite = undefined;
        storage.confirm = undefined;
        const restarted = await open(storage);
        expect((await restarted.service.save("story", "interrupted")).version).toBe(2);
        expect(restarted.service.list({ levels: [6] })).toHaveLength(1);
        await restarted.db.close();
    });

    it.each(["missing", "truncated"])("recovers working SQLite rows when the published package is %s", async mode => {
        const { db, service, storage } = await basic();
        await changeSpell(service, 3);
        const version = await service.save("story", "save");
        const good = await service.exportPack("story");
        await changeSpell(service, 4);
        if (mode === "missing") storage.files.delete(version.path);
        else storage.files.set(version.path, good.slice(0, 20));
        await db.close();

        const recovered = await open(storage);
        expect(recovered.service.list({ levels: [4] })).toHaveLength(1);
        await expect(recovered.service.exportPack("story")).rejects.toBeInstanceOf(PackFileUnavailable);
        await recovered.service.importPack(good);
        expect(await recovered.service.exportPack("story")).toEqual(good);
        expect(await recovered.service.save("story", "save")).toEqual(version);
        expect(recovered.service.list({ levels: [4] })).toHaveLength(1);
        expect((await recovered.service.save("story", "after-repair")).version).toBe(3);
        await recovered.db.close();
    });

    it("enforces foreign keys before and after snapshot exports", async () => {
        const { db } = await basic();
        for (let index = 0; index < 2; index++) {
            await expect(db.write(sql => {
                expect(sql.exec("PRAGMA foreign_keys")[0].values).toEqual([[1]]);
                sql.run("INSERT INTO spells (pack_id, local_id, level, school, casting_time, range_text, duration, description) VALUES ('story', 'absent', 1, 'school', '', '', '', '')");
            })).rejects.toThrow("FOREIGN KEY");
            await db.write(sql => { sql.run("UPDATE packs SET enabled = 1"); });
            expect(db.read(sql => sql.exec("PRAGMA foreign_keys")[0].values)).toEqual([[1]]);
        }
        await db.close();
    });
});
