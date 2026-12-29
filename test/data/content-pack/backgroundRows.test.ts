// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { migrateBackgroundSchema } from "../../../src/data/content-pack/backgroundMigration";
import { readBackground, writeBackground } from "../../../src/data/content-pack/backgroundRows";
import { backgroundDataSchema } from "../../../src/domain/content-pack/backgroundSchema";

it("round trips nested backgrounds through normalized rows", async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(readFileSync(new URL("../../../docs/v2/schemas/database-v2.sql", import.meta.url), "utf8").replace(/-- catalog-v2-extensions-begin[\s\S]*?-- catalog-v2-extensions-end\n/u, ""));
    migrateBackgroundSchema(db);
    db.run("INSERT INTO packs(pack_id,ruleset,draft_metadata_json) VALUES('book','2024','{}')");
    db.run("INSERT INTO entities(pack_id,local_id,kind,revision,name_ru) VALUES('book','one','background','r','Имя')");
    const data = backgroundDataSchema.parse({ skills: ["A", "", "A\0B"], equipments: ["x", "x"], toolOwnership: "", startGold: 0, description: "", homebrew: false, associatedMarkdown: "| A |\n|---|\n| x |", personalizationTables: [{ type: "", name: "N", formula: "", thead: [], tbody: [[], ["", "x"]] }] });
    writeBackground(db, "book", "one", data);
    expect(readBackground(db, "book", "one")).toEqual(data);
    writeBackground(db, "book", "one", { ...data, personalizationTables: undefined });
    expect(readBackground(db, "book", "one")?.personalizationTables).toBeUndefined();
    db.close();
});
