// @vitest-environment node
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { expect, it } from "vitest";
import { artifactDataSchema } from "src/domain/content-pack/artifactSchema";
import { readArtifact, writeArtifact } from "src/data/content-pack/artifactRows";
it("round trips optional fields, repeated values and distinct references", async () => {
 const SQL=await initSqlJs(), db=new SQL.Database(); db.run(readFileSync('docs/v2/schemas/database-v2.sql','utf8'));
 db.run("INSERT INTO packs(pack_id,ruleset,draft_metadata_json) VALUES('book','2024','{}')"); db.run("INSERT INTO entities(pack_id,local_id,kind,revision,name_en) VALUES('book','item','magic-item','r','Item')");
 const data=artifactDataSchema.parse({type:{name:'',order:0},price:{dmg:'',xge:null},rarity:{type:'',name:'Редкость',short:''},customization:false,homebrew:false,description:'',cost:{dmg:null,xge:''},detailType:[{name:'Клинок',type:'',entityId:'gear:sword'},{name:'',type:'',entityId:null}],images:['art:one','art:one'],detailCustomization:['','','A\0B']});
 writeArtifact(db,'book','item',data);
 for(const [role,n,id] of [['magic-item.base',0,'gear:sword'],['magic-item.image',0,'art:one'],['magic-item.image',1,'art:one']] as const){const [p,l]=id.split(':');db.run("INSERT INTO entity_refs(from_pack_id,from_local_id,role,field_path,ordinal,to_pack_id,to_local_id) VALUES('book','item',?,?,?,?,?)",[role,`${role}.${n}`,n,p,l]);}
 expect(readArtifact(db,'book','item')).toStrictEqual(data);
 const minimal=artifactDataSchema.parse({type:{name:''},price:{dmg:null,xge:null},rarity:{type:'',name:'',short:''},description:''});writeArtifact(db,'book','item',minimal);db.run("DELETE FROM entity_refs WHERE from_pack_id='book' AND from_local_id='item'");expect(readArtifact(db,'book','item')).toStrictEqual(minimal);db.close();
});
