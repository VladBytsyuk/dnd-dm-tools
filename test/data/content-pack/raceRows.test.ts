// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { readRaceData, writeRaceData } from "src/data/content-pack/raceRows";

it("round trips race and subrace ordered fields and full references", async () => {
    const SQL = await initSqlJs(), db = new SQL.Database();
    db.run(readFileSync("docs/v2/schemas/database-v2.sql", "utf8"));
    db.run("INSERT INTO packs(pack_id,ruleset,draft_metadata_json) VALUES('book','2024','{}')");
    db.run("INSERT INTO entities(pack_id,local_id,kind,revision,name_en) VALUES('book','race','race','r','Race'),('book','sub','subrace','r','Sub')");
    const data = {type:{name:"",order:0},group:{name:"",order:0},imageId:"art:portrait",size:"",description:"",abilities:[{key:"str",name:"",shortName:"",value:0},{key:"str",name:"",shortName:"",value:0}],speed:[{}, {name:"",value:0,additional:""}],skills:[{name:"",description:""}],additionalSections:[]};
    const sub = {...data,parentId:"book:race",additionalSections:[{title:"",markdown:""}]};
    writeRaceData(db,["book","race"],"race",data); writeRaceData(db,["book","sub"],"subrace",sub);
    for (const [local,role,target] of [["race","race.image","art:portrait"],["sub","race.image","art:portrait"],["sub","subrace.race","book:race"]]) {
        const [pack,id]=target.split(":"); db.run("INSERT INTO entity_refs(from_pack_id,from_local_id,role,field_path,ordinal,to_pack_id,to_local_id) VALUES('book',?,?,?,0,?,?)",[local,role,role,pack,id]);
    }
    expect(readRaceData(db,["book","race"],"race")).toStrictEqual(data);
    expect(readRaceData(db,["book","sub"],"subrace")).toStrictEqual(sub);
    db.close();
});
