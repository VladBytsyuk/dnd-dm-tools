// @vitest-environment node
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { V2Database } from "../../../src/data/content-pack/database";
import { ContentPackService, PackDeletionConflict, PackFileUnavailable } from "../../../src/data/content-pack/service";
import { PackSpellbookRepository } from "../../../src/data/repositories/PackSpellbookRepository";
import { PackFeatRepository } from "../../../src/data/repositories/PackFeatRepository";
import { PackEquipmentRepository } from "../../../src/data/repositories/PackEquipmentRepository";
import { PackWeaponRepository } from "../../../src/data/repositories/PackWeaponRepository";
import { PackArmorRepository } from "../../../src/data/repositories/PackArmorRepository";
import { PackDmScreenRepository } from "../../../src/data/repositories/PackDmScreenRepository";
import { applyFullViewModel, toFullViewModel } from "../../../src/ui/design-system/adapters";
import type { PackStorage } from "../../../src/data/content-pack/storage";
import { byteArraySource, openPack, writePack } from "../../../src/domain/content-pack";
import type { PackEntity, PackManifest } from "../../../src/domain/content-pack";

const schema = readFileSync(new URL("../../../docs/v2/schemas/database-v2.sql", import.meta.url), "utf8");
function version1Schema(): string {
    return schema.replace(/-- catalog-v2-extensions-begin[\s\S]*?-- catalog-v2-extensions-end\n/u, "")
        .replace("prerequisite_text TEXT, description TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),", "prerequisite_text TEXT, description TEXT,")
        .replace("weight_lb REAL, price_cp INTEGER, price_text TEXT, description TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),", "weight_lb REAL, price_cp INTEGER, price_text TEXT, description TEXT,")
        .replace("weapon_type TEXT, weapon_type_order INTEGER,", "weapon_type TEXT,")
        .replace("description TEXT, special TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),", "description TEXT, special TEXT,")
        .replace("armor_type TEXT, armor_type_order INTEGER,", "armor_type TEXT,")
        .replace("sort_order REAL NOT NULL, description TEXT, group_text TEXT, icon TEXT,", "sort_order INTEGER NOT NULL, description TEXT,")
        .replace("sort_order REAL, icon TEXT, description TEXT, group_text TEXT,", "sort_order INTEGER, icon TEXT, description TEXT,")
        .replace("sort_order REAL, code TEXT, description TEXT, group_text TEXT, icon TEXT,", "sort_order INTEGER, code TEXT, description TEXT,")
        .replace("position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT, distance TEXT,", "position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,")
        .replace("position INTEGER NOT NULL, category TEXT NOT NULL,\n    PRIMARY KEY (pack_id, local_id, position),\n    FOREIGN KEY (pack_id, local_id) REFERENCES equipment", "category TEXT NOT NULL,\n    PRIMARY KEY (pack_id, local_id, category),\n    FOREIGN KEY (pack_id, local_id) REFERENCES equipment")
        .replace("PRAGMA user_version = 2", "PRAGMA user_version = 1");
}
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
    it("publishes scoped catalog edits and journal together, or rolls both back", async () => {
        const { db, service } = await basic();
        let notices = 0;
        const unsubscribe = service.subscribe(() => notices++);
        await expect(service.atomic(async (scoped, candidate) => {
            await changeSpell(scoped, 2);
            expect((scoped.get("story:spark")!.entity as ReturnType<typeof spell>).data.level).toBe(2);
            candidate.run("CREATE TABLE scoped_journal (value TEXT)");
            candidate.run("INSERT INTO scoped_journal VALUES ('saved')");
            throw new Error("rollback");
        })).rejects.toThrow("rollback");
        expect((service.get("story:spark")!.entity as ReturnType<typeof spell>).data.level).toBe(0);
        expect(service.readSnapshot(db => db.exec("SELECT name FROM sqlite_master WHERE name='scoped_journal'"))).toEqual([]);
        expect(notices).toBe(0);
        await service.atomic(async (scoped, candidate) => {
            await changeSpell(scoped, 3);
            candidate.run("CREATE TABLE scoped_journal (value TEXT)");
            candidate.run("INSERT INTO scoped_journal VALUES ('saved')");
        });
        expect((service.get("story:spark")!.entity as ReturnType<typeof spell>).data.level).toBe(3);
        expect(service.readSnapshot(db => db.exec("SELECT value FROM scoped_journal")[0].values[0][0])).toBe("saved");
        expect(notices).toBe(1);
        unsubscribe(); await db.close();
    });
    it("round trips linked classes, subclasses and spells with structured progression", async () => {
        const { db, service } = await open();
        const base: Extract<PackEntity, { kind: "class" }> = { entityId: "book:mage", kind: "class", name: { ru: "Маг" }, data: {
            dice: "к8 + особое", content: "# Маг\n\n| Уровень | Особенность |\n| --- | --- |\n| 1 | Магия |",
            progression: { columns: [{ key: "slots", label: "Ячейки", prefix: "", suffix: "" }], levels: [
                { level: 0, proficiencyBonus: 0, features: [], values: {} },
                { level: 1, proficiencyBonus: 2, features: ["Магия", "Магия"], values: { slots: 0, note: "" } },
            ] },
        } };
        const sub: Extract<PackEntity, { kind: "subclass" }> = { entityId: "book:sub", kind: "subclass", name: { en: "School" },
            data: { dice: "", parentId: "book:mage", content: "", archetypeType: { name: "", order: 0 }, progression: { columns: [], levels: [] } } };
        const linked = spell("book");
        linked.data.classes = [{ entityId: "book:mage", label: "" }];
        linked.data.subclasses = [{ entityId: "book:sub" }];
        await service.importPack(await encode(manifest("book"), [base, sub, linked]));
        for (const entity of [base, sub, linked]) expect(service.get(entity.entityId)?.entity).toStrictEqual(entity);
        expect(service.list({ kind: "class", diceTypes: ["к8 + особое"] })).toStrictEqual([base]);
        expect(service.list({ kind: "spell", levels: [0], classId: "book:mage" })).toStrictEqual([linked]);
        expect(service.resolveLink(linked.entityId, sub.entityId, ["subclass"]).status).toBe("available");
        const changed = { ...base, data: { ...base.data, content: "# Изменено" } };
        await service.edit(changed, service.get(base.entityId)!.revision);
        await service.save("book", "classes-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(base.entityId)?.entity).toStrictEqual(changed);
        expect(clean.service.get(sub.entityId)?.entity).toStrictEqual(sub);
        expect(clean.service.get(linked.entityId)?.entity).toStrictEqual(linked);
        await clean.db.close(); await db.close();
    });

    it("round trips background tables and empty optional values through a package", async () => {
        const { db, service } = await open();
        const background: Extract<PackEntity, { kind: "background" }> = {
            entityId: "book:past", kind: "background", name: { en: "Past" },
            data: { skills: ["", "История", "История"], equipments: ["Верёвка", ""], toolOwnership: "", startGold: 0,
                description: "Описание", homebrew: false, associatedMarkdown: "# Детали\n\n| A | B |\n| - | - |\n| 1 | 2 |",
                personalizationTables: [{ type: "", name: "", formula: "", thead: ["", "A"], tbody: [[], ["", "0"], []] }] },
        };
        const empty: Extract<PackEntity, { kind: "background" }> = { entityId: "book:empty", kind: "background", name: { ru: "Пустая" },
            data: { skills: [], equipments: [], toolOwnership: "", startGold: 0, description: "", personalizationTables: [] } };
        await service.importPack(await encode(manifest("book"), [background, empty]));
        expect(service.get(background.entityId)?.entity).toStrictEqual(background);
        expect(service.get(empty.entityId)?.entity).toStrictEqual(empty);
        const edited = { ...background, data: { ...background.data, startGold: 1 } };
        await service.edit(edited, service.get(background.entityId)!.revision);
        await service.save("book", "background-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(background.entityId)?.entity).toStrictEqual(edited);
        expect(clean.service.get(empty.entityId)?.entity).toStrictEqual(empty);
        await clean.db.close(); await db.close();
    });

    it("round trips a monster with full links and compound indexed filters", async () => {
        const { db, service } = await open();
        const monster: Extract<PackEntity, { kind: "monster" }> = { entityId: "book:goblin", kind: "monster", name: { ru: "Гоблин", en: "Goblin" }, data: {
            type: { name: "гуманоид", order: 0 }, challengeRating: "1/4", images: ["book:portrait", "book:portrait"],
            armors: [{ name: "Кожа", type: "", entityId: "book:armor" }, { name: "Без", type: "", entityId: null }],
            hits: { average: 0, formula: "", sign: "", bonus: 0, text: "" }, speed: [{ name: "ходьба", value: 0, additional: "" }, {}],
            skills: [{ name: "Навык", value: 0 }, { name: "Навык", value: "0" }], damageImmunities: ["яд", "яд", ""], conditionImmunities: [],
            actions: [{ name: "Удар", value: 0, entityId: "book:feat", weaponId: "book:sword" }],
            senses: { passivePerception: "0", senses: [] }, legendary: { list: [], count: 0, description: "" }, description: "",
        } };
        const weapon: Extract<PackEntity, { kind: "weapon" }> = { entityId: "book:sword", kind: "weapon", name: { en: "Sword" },
            data: { type: { name: "" }, damage: { type: "" }, price: "", weight: 0, properties: [] } };
        const armor: Extract<PackEntity, { kind: "armor" }> = { entityId: "book:armor", kind: "armor", name: { en: "Armor" },
            data: { type: { name: "" }, armorClass: "", price: "", weight: 0, description: "", duration: "" } };
        const feat: Extract<PackEntity, { kind: "feat" }> = { entityId: "book:feat", kind: "feat", name: { en: "Feat" }, data: { requirements: "", description: "" } };
        const asset: Extract<PackEntity, { kind: "asset" }> = { entityId: "book:portrait", kind: "asset", name: { en: "Portrait" },
            data: { fileName: "portrait.png", mediaType: "image/png", byteLength: 3 } };
        await service.importPack(await encode(manifest("book"), [monster, weapon, armor, feat, asset], new Map([["portrait", Uint8Array.of(1, 2, 3)]])));
        expect(service.get(monster.entityId)?.entity).toStrictEqual(monster);
        expect(service.list({ kind: "monster", minChallenge: 0.25, maxChallenge: 0.25, monsterTypes: ["гуманоид"], damageImmunities: ["яд"], search: "gob" })).toStrictEqual([monster]);
        const changed = { ...monster, data: { ...monster.data, description: "Новое" } };
        await service.edit(changed, service.get(monster.entityId)!.revision);
        await service.save("book", "monster-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(monster.entityId)?.entity).toStrictEqual(changed);
        expect(await clean.service.asset("book:portrait")).toEqual(Uint8Array.of(1, 2, 3));
        await clean.db.close(); await db.close();
    });
    it("rejects local and cross-pack cycles in rule groups on import, edit and publication", async () => {
        const group = (id: string, parentId?: string): Extract<PackEntity, { kind: "rule-group" }> => ({
            entityId: id, kind: "rule-group", name: { en: id }, data: { order: 0, ...(parentId ? { parentId } : {}) },
        });
        await expect(encode(manifest("local"), [group("local:a", "local:b"), group("local:b", "local:a")])).rejects.toThrow(/cyclic/i);
        const { db, service } = await open();
        await service.importPack(await encode(manifest("first", "2024", ["second"]), [group("first:a", "second:b")]));
        await expect(service.importPack(await encode(manifest("second", "2024", ["first"]), [group("second:b", "first:a")]))).rejects.toThrow(/cyclic/i);
        expect(service.get("second:b")).toBeUndefined();
        await service.createPack(manifest("second"));
        await service.edit(group("second:b"));
        await expect(service.edit(group("second:b", "first:a"))).rejects.toThrow(/cyclic/i);
        expect(service.get("second:b")?.entity).toEqual(group("second:b"));
        await db.write(sql => sql.run(`INSERT INTO entity_refs (from_pack_id, from_local_id, role, field_path, to_pack_id, to_local_id)
            VALUES ('second', 'b', 'rule.parent', 'data.parentId', 'first', 'a')`));
        await expect(service.save("second", "cyclic")).rejects.toThrow(/cyclic/i);
        await db.close();
    });
    it("round trips rule groups, rules and conditions through the DM screen catalog", async () => {
        const { db, service } = await open();
        const group: PackEntity = { entityId: "book:group", kind: "rule-group", name: { ru: "Раздел" }, data: { order: 0, description: "", group: "", icon: "" } };
        const rule: PackEntity = { entityId: "book:rule", kind: "rule", name: { en: "Rule" }, data: { order: 1, groupId: "book:group", description: "Текст" } };
        const condition: PackEntity = { entityId: "book:condition", kind: "condition", name: { ru: "Состояние" }, data: { order: 2, groupId: "book:group", code: "", description: "" } };
        await service.importPack(await encode(manifest("book"), [group, rule, condition]));
        await expect(encode(manifest("bad"), [{ entityId: "bad:rule", kind: "rule", name: { en: "Bad" }, data: { order: 0, parentId: "bad:group" } } as unknown as PackEntity])).rejects.toThrow();
        for (const entity of [group, rule, condition]) expect(service.get(entity.entityId)?.entity).toEqual(entity);
        expect(db.read(sql => sql.exec("SELECT role, field_path FROM entity_refs WHERE from_pack_id = 'book' AND from_local_id = 'rule'")[0].values)).toEqual([["rule.group", "data.groupId"]]);
        const repo = new PackDmScreenRepository(async () => service);
        await repo.initialize();
        expect((await repo.getAllRootItems()).map(item => item.url)).toEqual(["book:group"]);
        expect((await repo.getChildren((await repo.getFullItemByUrl("book:group"))!)).map(item => item.url)).toEqual(["book:rule", "book:condition"]);
        const item = (await repo.getFullItemByUrl("book:rule"))!;
        expect((await repo.putItem({ ...item, description: "Изменено" }, { originalUrl: item.url })).ok).toBe(true);
        await service.save("book", "rules-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get("book:rule")?.entity).toEqual({ ...rule, data: { ...rule.data, description: "Изменено" } });
        await service.setCatalog("2014");
        expect(await repo.getAllRootItems()).toEqual([]);
        repo.dispose(); await clean.db.close(); await db.close();
    });
    it("migrates a version 1 database without losing installed spells or drafts", async () => {
        const storage = new MemoryStorage();
        const version1 = version1Schema();
        expect(version1).not.toBe(schema);
        const oldDb = await V2Database.open(SQL, storage, version1);
        const oldService = new ContentPackService(oldDb, storage);
        await oldService.createPack(manifest("draft"));
        await oldService.edit(spell("draft"));
        await oldDb.close();

        const migrated = await open(storage);
        expect(migrated.db.read(db => db.exec("PRAGMA user_version")[0].values[0][0])).toBe(2);
        expect(migrated.service.get("draft:spark")?.entity).toEqual(spell("draft"));
        expect(migrated.service.packs()[0].changes).toBe(1);
        expect(migrated.db.read(db => db.exec("PRAGMA table_info(feats)")[0].values.some(row => row[1] === "homebrew"))).toBe(true);
        await migrated.db.close();
    });

    it("preserves the previous database if migration publication fails", async () => {
        const storage = new MemoryStorage();
        const version1 = version1Schema();
        const oldDb = await V2Database.open(SQL, storage, version1);
        const oldService = new ContentPackService(oldDb, storage);
        await oldService.createPack(manifest("draft"));
        await oldService.edit(spell("draft"));
        await oldDb.close();
        storage.beforeWrite = async path => { if (path.startsWith("database.")) throw new Error("disk full"); };
        await expect(open(storage)).rejects.toThrow("disk full");
        storage.beforeWrite = undefined;
        const recovered = await open(storage);
        expect(recovered.service.get("draft:spark")?.entity).toEqual(spell("draft"));
        await recovered.db.close();
    });

    it("round trips feat fields including absent and false homebrew", async () => {
        const { db, service } = await open();
        const one: Extract<PackEntity, { kind: "feat" }> = {
            entityId: "book:first", kind: "feat", name: { ru: "Первая" },
            source: { name: "Книга", pages: "7", homebrew: false },
            data: { requirements: "", description: "Описание", homebrew: false },
        };
        const two: typeof one = { entityId: "book:second", kind: "feat", name: { en: "Second" }, data: { requirements: "", description: "" } };
        await service.importPack(await encode(manifest("book"), [one, two]));
        expect(service.get(one.entityId)?.entity).toEqual(one);
        expect(service.get(two.entityId)?.entity).toEqual(two);
        const repository = new PackFeatRepository(async () => service);
        await repository.initialize();
        expect((await repository.getFilteredSmallItems("пер", { sources: ["Книга*"] })).map(item => item.url)).toEqual([one.entityId]);
        const sameName = { ...one, entityId: "other:first" };
        await service.importPack(await encode(manifest("other"), [sameName]));
        expect(await repository.getFullItemByName("Первая")).toBeNull();
        expect((await repository.getFullItemByUrl("other:first"))?.url).toBe("other:first");
        const current = (await repository.getFullItemByUrl(one.entityId))!;
        const view = toFullViewModel("feats", current) as any;
        view.description.html = "Изменено";
        const edited = applyFullViewModel("feats", current, view) as typeof current;
        expect((await repository.putItem(edited, { originalUrl: current.url })).ok).toBe(true);
        const changed = { ...one, data: { ...one.data, description: "Изменено" } };
        expect(service.get(one.entityId)?.entity).toEqual(changed);
        await service.save("book", "feat-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(one.entityId)?.entity).toEqual(changed);
        expect(clean.service.get(two.entityId)?.entity).toEqual(two);
        await service.setCatalog("2014");
        expect(await repository.getAllSmallItems()).toEqual([]);
        await service.setCatalog("2024", "book", false);
        expect((await repository.getAllSmallItems()).map(item => item.url)).toEqual(["other:first"]);
        repository.dispose();
        await clean.db.close();
        await db.close();
    });

    it("round trips equipment with ordered repeated categories, empty price and zero weight", async () => {
        const { db, service } = await open();
        const item: Extract<PackEntity, { kind: "equipment" }> = {
            entityId: "book:rope", kind: "equipment", name: { ru: "Верёвка", en: "Rope" },
            source: { name: "Книга", code: "BK", group: { name: "Основная", code: "Basic" }, pages: "5" },
            data: { price: "", weight: 0, description: "Описание", categories: ["Инструмент", "", "Инструмент", "A\0B"], homebrew: false },
        };
        const empty: typeof item = { entityId: "book:other", kind: "equipment", name: { en: "Other" }, data: { description: "", categories: [] } };
        await service.importPack(await encode(manifest("book"), [item, empty]));
        expect(service.get(item.entityId)?.entity).toEqual(item);
        expect(service.get(empty.entityId)?.entity).toEqual(empty);
        expect(service.list({ kind: "equipment", minWeight: 0, maxWeight: 0, homebrew: false, categories: ["Инструмент"] })).toEqual([item]);
        const repository = new PackEquipmentRepository(async () => service);
        await repository.initialize();
        expect((await repository.getFilteredSmallItems("rope", { sources: ["BK"], categories: ["Инструмент"] })).map(value => value.url)).toEqual([item.entityId]);
        const current = (await repository.getFullItemByUrl(item.entityId))!;
        const view = toFullViewModel("equipment", current) as any;
        view.description.html = "Новое описание";
        const edited = applyFullViewModel("equipment", current, view) as typeof current;
        expect((await repository.putItem(edited, { originalUrl: current.url })).ok).toBe(true);
        const expected = { ...item, data: { ...item.data, description: "Новое описание" } };
        expect(service.get(item.entityId)?.entity).toEqual(expected);
        await service.save("book", "equipment-edit");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(item.entityId)?.entity).toEqual(expected);
        expect(clean.service.get(empty.entityId)?.entity).toEqual(empty);
        repository.dispose();
        await clean.db.close();
        await db.close();
    });

    it("round trips weapons and armor through the editor, SQL filters and publication", async () => {
        const { db, service } = await open();
        const weapon: Extract<PackEntity, { kind: "weapon" }> = {
            entityId: "book:sword", kind: "weapon", name: { ru: "Клинок", en: "Blade" },
            source: { name: "Книга", code: "BK", group: { name: "", code: "Basic" }, pages: "12" },
            data: { type: { name: "Воинское рукопашное", order: 0 }, damage: { dice: "особая формула", type: "рубящий" },
                price: "", weight: 0, homebrew: false, mastery2024: "sap", special: "", description: "", properties: [
                    { name: "Лёгкое", entityId: "rules:light", distance: "", description: "" },
                    { name: "Метательное", distance: "20/60", description: "Дальность\0текст" },
                    { name: "Лёгкое", description: "Повтор" },
                ] },
        };
        const armor: Extract<PackEntity, { kind: "armor" }> = {
            entityId: "book:armor", kind: "armor", name: { en: "Armor" },
            data: { type: { name: "Средний", order: 0 }, armorClass: "13 + модификатор Ловкости (макс. 2)",
                price: "", weight: 0, disadvantage: false, requirement: 0, description: "", duration: "1 мин / 2 мин" },
        };
        await service.importPack(await encode(manifest("book", "2024", ["rules"]), [weapon, armor]));
        expect(service.get(weapon.entityId)?.entity).toEqual(weapon);
        expect(service.get(armor.entityId)?.entity).toEqual(armor);
        expect(service.list({ kind: "weapon", weaponTypes: [weapon.data.type.name], damageDice: ["особая формула"], damageTypes: ["рубящий"], masteries: ["sap"], minWeight: 0, maxWeight: 0, homebrew: false })).toEqual([weapon]);
        expect(service.list({ kind: "armor", armorTypes: ["Средний"], stealthDisadvantage: false, minStrength: 0, maxStrength: 0 })).toEqual([armor]);
        const weapons = new PackWeaponRepository(async () => service);
        const armors = new PackArmorRepository(async () => service);
        await weapons.initialize();
        await armors.initialize();
        const currentWeapon = (await weapons.getFullItemByUrl(weapon.entityId))!;
        const weaponView = toFullViewModel("arsenal", currentWeapon) as any;
        weaponView.price = "1 зм";
        const editedWeapon = applyFullViewModel("arsenal", currentWeapon, weaponView) as typeof currentWeapon;
        expect((await weapons.putItem(editedWeapon, { originalUrl: currentWeapon.url })).ok).toBe(true);
        const currentArmor = (await armors.getFullItemByUrl(armor.entityId))!;
        const armorView = toFullViewModel("armory", currentArmor) as any;
        armorView.price = "2 зм";
        const editedArmor = applyFullViewModel("armory", currentArmor, armorView) as typeof currentArmor;
        expect((await armors.putItem(editedArmor, { originalUrl: currentArmor.url })).ok).toBe(true);
        const expectedWeapon = { ...weapon, data: { ...weapon.data, price: "1 зм" } };
        const expectedArmor = { ...armor, data: { ...armor.data, price: "2 зм" } };
        expect(service.get(weapon.entityId)?.entity).toEqual(expectedWeapon);
        expect(service.get(armor.entityId)?.entity).toEqual(expectedArmor);
        await service.save("book", "weapons-and-armor");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(weapon.entityId)?.entity).toEqual(expectedWeapon);
        expect(clean.service.get(armor.entityId)?.entity).toEqual(expectedArmor);
        weapons.dispose(); armors.dispose();
        await clean.db.close();
        await db.close();
    });

    it("rejects edition-2024 weapon mastery in a 2014 pack", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("old", "2014"));
        const weapon: Extract<PackEntity, { kind: "weapon" }> = {
            entityId: "old:sword", kind: "weapon", name: { en: "Sword" },
            data: { type: { name: "" }, damage: { type: "" }, price: "", weight: 0, properties: [], mastery2024: "sap" },
        };
        await expect(service.edit(weapon)).rejects.toThrow(/2024/i);
        expect(service.get("old:sword")).toBeUndefined();
        await expect(encode(manifest("old", "2014"), [weapon])).rejects.toThrow(/2024/i);
        await db.close();
    });
    it("connects the spellbook projection and editor to the visible catalog and publishes edits", async () => {
        const { db, service } = await open();
        const original = spell("story");
        original.name = { en: "Spark" };
        original.data.components = {};
        delete original.data.upper;
        original.data.classes = [{ entityId: "classes:wizard", icon: "", class: "wizard" }];
        await service.importPack(await encode(manifest("story", "2024", ["classes"]), [original]));
        await service.importPack(await encode(manifest("other"), [spell("other")]));
        const repository = new PackSpellbookRepository(async () => service);
        await repository.initialize();
        let notifications = 0;
        repository.subscribeExternalChanges(() => notifications++);
        expect((await repository.getFilteredSmallItems("spark", { levels: [0], schools: ["Эвокация"], sources: ["BK"] })).map(item => item.url))
            .toEqual(["other:spark", "story:spark"]);
        expect((await repository.getFilteredSmallItems("spark", { levels: [0], schools: ["Эвокация"], sources: ["BK"], classes: ["classes:wizard"] })).map(item => item.url)).toEqual(["story:spark"]);
        expect(await repository.getFilteredSmallItems("spark", { levels: [0], schools: ["Эвокация"], sources: ["BK"], classes: ["other:wizard"] })).toEqual([]);
        const firstPage = await repository.getSmallItemsPage(null, { offset: 0, limit: 1 });
        const secondPage = await repository.getSmallItemsPage(null, { offset: 1, limit: 1 });
        expect(firstPage.hasMore).toBe(true);
        expect(secondPage.hasMore).toBe(false);
        expect(new Set([...firstPage.items, ...secondPage.items].map(item => item.url))).toEqual(new Set(["other:spark", "story:spark"]));
        expect(await repository.getFullItemByName("Spark")).toBeNull();
        const current = (await repository.getFullItemByUrl("story:spark"))!;
        const view = toFullViewModel("spellbook", current);
        const edited = applyFullViewModel("spellbook", current, view) as typeof current;
        edited.level = 4;
        expect(await repository.putItem(edited, { originalUrl: current.url, originalOrigin: "pack" })).toEqual({ ok: true });
        const saved = service.get("story:spark")!.entity as typeof original;
        expect(saved).toEqual({ ...original, data: { ...original.data, level: 4 } });
        expect((await repository.getFilteredSmallItems("spark", { levels: [4], schools: ["Эвокация"], sources: ["BK"] })).map(item => item.url)).toEqual(["story:spark"]);
        expect((await repository.putItem(edited, { originalUrl: current.url })).ok).toBe(false);
        await repository.favorites.set("spellbook", "story:spark", true);
        expect(repository.favorites.listUrls("spellbook")).toEqual(["story:spark"]);
        expect((await repository.getFavoriteSmallItems(null)).map(item => item.url)).toEqual(["story:spark"]);
        await service.save("story", "spellbook-edit");
        const exported = await service.exportPack("story");
        const clean = await open();
        await clean.service.importPack(exported);
        expect(clean.service.get("story:spark")?.entity).toEqual(saved);
        await service.setCatalog("2014");
        expect(repository.favorites.listUrls("spellbook")).toEqual([]);
        expect(await repository.getFullItemByUrl("story:spark")).toBeNull();
        expect(await repository.getAllSmallItems()).toEqual([]);
        await service.setCatalog("2024", "story", false);
        expect(await repository.getFullItemByUrl("story:spark")).toBeNull();
        expect((await repository.putItem({ ...edited, url: "story:new" })).ok).toBe(false);
        expect(notifications).toBeGreaterThanOrEqual(3);
        repository.dispose();
        await clean.db.close();
        await db.close();
    });

    it("can explicitly set false, empty text and empty lists on a spell with absent fields", async () => {
        const { db, service } = await open();
        const original = spell("book");
        original.data.components = {};
        delete original.data.upper;
        delete original.data.classes;
        delete original.data.subclasses;
        await service.importPack(await encode(manifest("book"), [original]));
        const repo = new PackSpellbookRepository(async () => service);
        await repo.initialize();
        const current = (await repo.getFullItemByUrl(original.entityId))!;
        const view = toFullViewModel("spellbook", current) as any;
        expect(view.components.verbal).toBeUndefined();
        expect(view.higherLevels).toBeUndefined();
        expect(view.classes).toBeUndefined();
        view.components.verbal = false;
        view.higherLevels = { html: "" };
        view.classes = [];
        const edited = applyFullViewModel("spellbook", current, view) as typeof current;
        expect((await repo.putItem(edited, { originalUrl: current.url })).ok).toBe(true);
        const result = service.get(original.entityId)!.entity as typeof original;
        expect(result.data.components).toStrictEqual({ v: false });
        expect(result.data.upper).toBe("");
        expect(result.data.classes).toStrictEqual([]);
        expect(result.data.subclasses).toBeUndefined();
        await service.save("book", "spell-empty");
        const clean = await open();
        await clean.service.importPack(await service.exportPack("book"));
        expect(clean.service.get(original.entityId)?.entity).toStrictEqual(result);
        repo.dispose(); await clean.db.close(); await db.close();
    });

    it("creates spells only in the visible pack and rejects an existing full ID", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("draft"));
        const repository = new PackSpellbookRepository(async () => service);
        await repository.initialize();
        const empty = repository.createEmptyFullItem();
        const created = { ...empty, url: "draft:new", name: { rus: "Новое", eng: "" }, school: "Школа" };
        expect(await repository.putItem(created)).toEqual({ ok: true });
        expect((await repository.putItem(created)).ok).toBe(false);
        expect((await repository.getFullItemByUrl("draft:new"))?.name.rus).toBe("Новое");
        repository.dispose();
        await db.close();
    });

    it("keeps per-occurrence class metadata when links are reordered", async () => {
        const { db, service } = await open();
        await service.createPack(manifest("draft", "2024", ["classes"]));
        const original = spell("draft");
        original.data.classes = [
            { entityId: "classes:wizard", icon: "", class: "first" },
            { entityId: "classes:bard", label: "Бард", icon: "lute" },
            { entityId: "classes:wizard", label: "Другой", class: "last" },
        ];
        await service.edit(original);
        const repository = new PackSpellbookRepository(async () => service);
        await repository.initialize();
        const current = (await repository.getFullItemByUrl(original.entityId))!;
        const view = toFullViewModel("spellbook", current) as any;
        view.classes = [view.classes[2], view.classes[0], view.classes[1]];
        const edited = applyFullViewModel("spellbook", current, view) as typeof current;
        expect((await repository.putItem(edited, { originalUrl: current.url })).ok).toBe(true);
        expect((service.get(original.entityId)!.entity as typeof original).data.classes).toEqual([
            original.data.classes[2], original.data.classes[0], original.data.classes[1],
        ]);
        repository.dispose();
        await db.close();
    });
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
        expect(service.list({ kind: "spell", levels: [0], schools: ["Эвокация"], classId: "classes:wizard", search: "иск" })).toEqual([startingSpell]);
        expect(service.list({ kind: "spell", levels: [0], schools: ["Эвокация"], classId: "classes:wizard", search: "SPARK" })).toEqual([startingSpell]);
        expect(service.list({ kind: "spell", levels: [0], schools: ["Эвокация"], classId: "other:wizard" })).toEqual([]);
        expect(service.resolve("other:spark").status).toBe("disabled");

        await changeSpell(service, 4);
        expect(service.list({ kind: "spell", maxLevel: 0 })).toEqual([]);
        expect(service.list({ kind: "spell", levels: [0], schools: ["Эвокация"], classId: "classes:wizard" })).toEqual([]);
        expect(service.list({ kind: "spell", levels: [4], schools: ["Эвокация"], classId: "classes:wizard", search: "spark" })).toHaveLength(1);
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
