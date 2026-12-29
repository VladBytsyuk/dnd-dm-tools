// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { monsterDataSchema } from "src/domain/content-pack/monsterSchema";
import { migrateMonsterSchema } from "src/data/content-pack/monsterMigration";
import { readMonster, writeMonster } from "src/data/content-pack/monsterRows";

const SQL = await initSqlJs();
const schema = readFileSync(new URL("../../../docs/v2/schemas/database-v2.sql", import.meta.url), "utf8");

describe("normalized monster rows", () => {
    it("round trips nested values, missing arrays, duplicate entries and distinct references", () => {
        const db = new SQL.Database(); db.run(schema.replace(/-- catalog-v2-extensions-begin[\s\S]*?-- catalog-v2-extensions-end\n/u, "")); migrateMonsterSchema(db);
        db.run("INSERT INTO packs (pack_id,ruleset,draft_metadata_json) VALUES ('book','2024','{}')");
        db.run("INSERT INTO entities (pack_id,local_id,kind,revision,name_ru) VALUES ('book','goblin','monster','r','Гоблин')");
        const monster = monsterDataSchema.parse({
            type: { name: "гуманоид", order: 0 }, challengeRating: "1/4", size: { rus: "", eng: "Small", cell: "" },
            experience: 0, proficiencyBonus: "", alignment: "", armorClass: 0,
            armors: [{ name: "Кожа", type: "", entityId: "gear:leather" }, { name: "Без", type: "", entityId: null }],
            hits: { average: 0, formula: "", bonus: 0 }, speed: [{ name: "ходьба", value: 0, additional: "" }, {}, { name: "ходьба", value: 30 }],
            ability: { str: 0, dex: 1, con: 2, int: 3, wiz: 4, cha: 5 }, savingThrows: [{ name: "Сила", shortName: "с", value: 0 }],
            skills: [{ name: "Навык", value: 0 }, { name: "Навык", value: "0" }], damageImmunities: ["яд", "", "яд"],
            conditionImmunities: [], senses: { passivePerception: "0", senses: [{ name: "Тьма", value: 0 }] }, languages: [],
            feats: [{ name: "", value: "" }], actions: [{ name: "Удар", value: 0, entityId: "magic:effect", weaponId: "gear:sword" }, { name: "Удар", value: "0" }],
            bonusActions: [], legendary: { list: [], count: 0, description: "" }, mythic: { list: [{ name: "X", value: "" }], count: 0, description: "" },
            lair: { description: "", action: "", effect: "" }, description: "", tags: [{ name: "", description: "" }], environment: ["", "лес", "лес"],
            images: ["art:one", "art:one"],
        });
        writeMonster(db, "book", "goblin", monster);
        const addRef = (role: string, ordinal: number, target: string) => {
            const [pack, local] = target.split(":");
            db.run("INSERT INTO entity_refs (from_pack_id,from_local_id,role,field_path,ordinal,to_pack_id,to_local_id) VALUES ('book','goblin',?,?,?,?,?)", [role, `${role}.${ordinal}`, ordinal, pack, local]);
        };
        addRef("monster.armor", 0, "gear:leather");
        addRef("monster.actions.entity", 0, "magic:effect");
        addRef("monster.actions.weapon", 0, "gear:sword");
        addRef("monster.image", 0, "art:one"); addRef("monster.image", 1, "art:one");
        expect(readMonster(db, "book", "goblin")).toEqual(monster);
        expect(db.exec("SELECT challenge_rating FROM monsters")[0].values[0][0]).toBe(0.25);
        const minimal = monsterDataSchema.parse({ type: "", challengeRating: "", images: [] });
        writeMonster(db, "book", "goblin", minimal);
        db.run("DELETE FROM entity_refs WHERE from_pack_id='book' AND from_local_id='goblin'");
        expect(readMonster(db, "book", "goblin")).toEqual(minimal);
        db.close();
    });
});
