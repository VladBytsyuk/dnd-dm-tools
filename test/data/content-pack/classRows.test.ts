// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { migrateClassSchema } from "../../../src/data/content-pack/classMigration";
import { readClassData, writeClassData } from "../../../src/data/content-pack/classRows";

it("round trips class progression with ordering, optional fields, empty strings and zero", async () => {
    const SQL = await initSqlJs(); const db = new SQL.Database();
    db.run(readFileSync("docs/v2/schemas/database-v2.sql", "utf8").replace(/-- catalog-v2-extensions-begin[\s\S]*?-- catalog-v2-extensions-end\n/u, "")); migrateClassSchema(db);
    db.run("INSERT INTO packs (pack_id,ruleset,draft_metadata_json) VALUES ('book','2024','{}')");
    db.run("INSERT INTO entities (pack_id,local_id,kind,revision,name_en) VALUES ('book','mage','class','r','Mage'), ('book','sub','subclass','r','Sub')");
    const data = { dice:"1d8+0",content:"",progression:{columns:[{key:"a",label:"",prefix:""},{key:"b",label:"B"}],levels:[{level:0,proficiencyBonus:0,features:["", "x", "x"],values:{a:"",b:0}},{level:1,proficiencyBonus:2,features:[],values:{}}]} };
    writeClassData(db,["book","mage"],"class",data);
    expect(readClassData(db,["book","mage"])).toEqual(data);
    const sub = { dice:"", parentId:"book:mage", archetypeType:{name:"",order:0} };
    writeClassData(db,["book","sub"],"subclass",sub);
    expect(() => readClassData(db,["book","sub"])).toThrow("parent reference");
    db.run("INSERT INTO entity_refs (from_pack_id,from_local_id,role,field_path,ordinal,to_pack_id,to_local_id) VALUES ('book','sub','subclass.class','data.parentId',0,'book','mage')");
    expect(readClassData(db,["book","sub"])).toEqual(sub);
    writeClassData(db,["book","mage"],"class",{ dice:"к4", progression:{columns:[],levels:[]} });
    expect(readClassData(db,["book","mage"])).toEqual({ dice:"к4", progression:{columns:[],levels:[]} });
    db.close();
});
