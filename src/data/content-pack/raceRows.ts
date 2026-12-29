import type { Database, SqlValue } from "sql.js";
import { raceDataSchema, subraceDataSchema, type RaceData, type SubraceData } from "../../domain/content-pack/raceSchema";
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { ignoreBOM: true });
const bind = (value: string | undefined): SqlValue => value === undefined ? null : enc.encode(value);
const rows = (db: Database, query: string, args: SqlValue[]) => db.exec(query, args)[0]?.values ?? [];
const str = (value: SqlValue) => value instanceof Uint8Array ? dec.decode(value) : String(value);
const opt = (value: SqlValue) => value === null ? undefined : str(value);
const present = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([,v]) => v !== undefined)) as T;

/** Caller writes entity and entity_refs transactionally. */
export function writeRaceData(db: Database, key: [string,string], kind: "race" | "subrace", input: RaceData | SubraceData): void {
    const data = kind === "race" ? raceDataSchema.parse(input) : subraceDataSchema.parse(input);
    const table = kind === "race" ? "races" : "subraces";
    db.run(`INSERT INTO ${table} (pack_id,local_id,creature_type,type_order,group_name,group_order,size,description,has_sections)
        VALUES (?,?,CAST(? AS TEXT),?,CAST(? AS TEXT),?,CAST(? AS TEXT),CAST(? AS TEXT),?)
        ON CONFLICT(pack_id,local_id) DO UPDATE SET creature_type=excluded.creature_type,type_order=excluded.type_order,group_name=excluded.group_name,group_order=excluded.group_order,size=excluded.size,description=excluded.description,has_sections=excluded.has_sections`,
        [...key,bind(data.type.name),data.type.order ?? null,bind(data.group?.name),data.group?.order ?? null,bind(data.size),bind(data.description),Number(data.additionalSections !== undefined)]);
    db.run("DELETE FROM race_ordered_values WHERE pack_id=? AND local_id=?", key);
    const add = (category:string, position:number, a?:string, b?:string, c?:string, n?:number) => db.run(
        "INSERT INTO race_ordered_values VALUES (?,?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),?)",
        [...key,category,position,bind(a),bind(b),bind(c),n ?? null]);
    data.abilities.forEach((v,i)=>add("ability",i,v.key,v.name,v.shortName,v.value));
    data.speed.forEach((v,i)=>add("speed",i,v.name,v.additional,undefined,v.value));
    data.skills.forEach((v,i)=>add("skill",i,v.name,v.description));
    data.additionalSections?.forEach((v,i)=>add("section",i,v.title,v.markdown));
}
export function readRaceData(db: Database, key: [string,string], kind: "race" | "subrace"): RaceData | SubraceData | undefined {
    const table = kind === "race" ? "races" : "subraces";
    const row = rows(db,`SELECT CAST(creature_type AS BLOB),type_order,CAST(group_name AS BLOB),group_order,CAST(size AS BLOB),CAST(description AS BLOB),has_sections FROM ${table} WHERE pack_id=? AND local_id=?`,key)[0];
    if (!row) return;
    const list = (category:string) => rows(db,"SELECT CAST(text1 AS BLOB),CAST(text2 AS BLOB),CAST(text3 AS BLOB),number_value FROM race_ordered_values WHERE pack_id=? AND local_id=? AND category=? ORDER BY position",[...key,category]);
    const ref = (role:string) => rows(db,"SELECT to_pack_id || ':' || to_local_id FROM entity_refs WHERE from_pack_id=? AND from_local_id=? AND role=? ORDER BY ordinal LIMIT 1",[...key,role])[0]?.[0];
    const common = present({ type: present({name:str(row[0]),order:row[1] === null ? undefined : Number(row[1])}),
        group: row[2] === null ? undefined : present({name:str(row[2]),order:row[3] === null ? undefined : Number(row[3])}),
        imageId: ref("race.image") === undefined ? undefined : String(ref("race.image")), size:str(row[4]),description:str(row[5]),
        abilities:list("ability").map(v=>({key:str(v[0]),name:str(v[1]),shortName:str(v[2]),value:Number(v[3])})),
        speed:list("speed").map(v=>present({name:opt(v[0]),additional:opt(v[1]),value:v[3] === null ? undefined : Number(v[3])})),
        skills:list("skill").map(v=>({name:str(v[0]),description:str(v[1])})),
        additionalSections:row[6] ? list("section").map(v=>({title:str(v[0]),markdown:str(v[1])})) : undefined });
    if (kind === "race") return raceDataSchema.parse(common);
    const parentId = ref("subrace.race");
    if (parentId === undefined) throw new Error("Subrace parent reference is missing");
    return subraceDataSchema.parse({...common,parentId:String(parentId)});
}
