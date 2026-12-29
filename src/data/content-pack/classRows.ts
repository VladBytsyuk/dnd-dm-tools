import type { Database, SqlValue } from "sql.js";
import { classDataSchema, subclassDataSchema, type ClassData, type SubclassData } from "../../domain/content-pack/classSchema";
const enc = new TextEncoder(), dec = new TextDecoder();
const text = (value: string | undefined): SqlValue => value === undefined ? null : enc.encode(value);
const str = (value: SqlValue): string => value instanceof Uint8Array ? dec.decode(value) : String(value);
const optional = (value: SqlValue): string | undefined => value === null ? undefined : str(value);
function present<T extends object>(value: T): T {
    const result = { ...value };
    for (const key of Object.keys(result) as (keyof T)[]) if (result[key] === undefined) delete result[key];
    return result;
}
const rows = (db: Database, sql: string, args: SqlValue[]) => db.exec(sql, args)[0]?.values ?? [];
export function writeClassData(db: Database, key: [string,string], kind: "class" | "subclass", input: ClassData | SubclassData): void {
    const data = kind === "class" ? classDataSchema.parse(input) : subclassDataSchema.parse(input);
    const subclass = kind === "subclass" ? data as SubclassData : undefined;
    db.run("DELETE FROM class_progression_columns WHERE pack_id=? AND local_id=?", key);
    db.run("DELETE FROM class_progression_levels WHERE pack_id=? AND local_id=?", key);
    if (kind === "class") {
        db.run(`INSERT INTO classes (pack_id,local_id,dice_text,description,has_progression) VALUES (?,?,CAST(? AS TEXT),CAST(? AS TEXT),?)
            ON CONFLICT(pack_id,local_id) DO UPDATE SET dice_text=excluded.dice_text,description=excluded.description,has_progression=excluded.has_progression`, [...key,text(data.dice),text(data.content),Number(data.progression !== undefined)]);
    } else {
        db.run(`INSERT INTO subclasses (pack_id,local_id,dice_text,description,has_progression,archetype_type,archetype_order) VALUES (?,?,CAST(? AS TEXT),CAST(? AS TEXT),?,CAST(? AS TEXT),?)
            ON CONFLICT(pack_id,local_id) DO UPDATE SET dice_text=excluded.dice_text,description=excluded.description,has_progression=excluded.has_progression,archetype_type=excluded.archetype_type,archetype_order=excluded.archetype_order`, [...key,text(data.dice),text(data.content),Number(data.progression !== undefined),text(subclass?.archetypeType?.name),subclass?.archetypeType?.order ?? null]);
    }
    data.progression?.columns.forEach((c,i) => db.run("INSERT INTO class_progression_columns VALUES (?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT))", [...key,i,text(c.key),text(c.label),text(c.prefix),text(c.suffix)]));
    data.progression?.levels.forEach((level,i) => {
        db.run("INSERT INTO class_progression_levels VALUES (?,?,?,?,?,?,?)", [...key,i,level.level,level.proficiencyBonus,Number(level.features !== undefined),Number(level.values !== undefined)]);
        level.features?.forEach((value,j) => db.run("INSERT INTO class_progression_features VALUES (?,?,?,?,CAST(? AS TEXT))", [...key,i,j,text(value)]));
        Object.entries(level.values ?? {}).forEach(([name,value],j) => db.run("INSERT INTO class_progression_values VALUES (?,?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),?)", [...key,i,j,text(name),typeof value === "string" ? text(value) : null,typeof value === "number" ? value : null]));
    });
}
export function readClassData(db: Database, key: [string,string]): ClassData | SubclassData | undefined {
    const r = rows(db, `SELECT e.kind, CAST(coalesce(c.dice_text,s.dice_text) AS BLOB),
        CAST(CASE WHEN e.kind='class' THEN c.description ELSE s.description END AS BLOB),
        CAST((SELECT to_pack_id || ':' || to_local_id FROM entity_refs WHERE from_pack_id=e.pack_id AND from_local_id=e.local_id AND role='subclass.class' ORDER BY ordinal LIMIT 1) AS BLOB),
        CAST(s.archetype_type AS BLOB),s.archetype_order,coalesce(c.has_progression,s.has_progression)
        FROM entities e LEFT JOIN classes c USING(pack_id,local_id) LEFT JOIN subclasses s USING(pack_id,local_id)
        WHERE e.pack_id=? AND e.local_id=? AND e.kind IN ('class','subclass') AND coalesce(c.dice_text,s.dice_text) IS NOT NULL`,key)[0];
    if (!r) return;
    if (r[0] === "subclass" && r[3] === null) throw new Error("Subclass parent reference is missing");
    const progression = r[6] ? {
        columns: rows(db,"SELECT CAST(key AS BLOB),CAST(label AS BLOB),CAST(prefix AS BLOB),CAST(suffix AS BLOB) FROM class_progression_columns WHERE pack_id=? AND local_id=? ORDER BY position",key).map(c => present({ key:str(c[0]),label:str(c[1]),prefix:optional(c[2]),suffix:optional(c[3]) })),
        levels: rows(db,"SELECT position,level,proficiency,has_features,has_values FROM class_progression_levels WHERE pack_id=? AND local_id=? ORDER BY position",key).map(l => present({ level:Number(l[1]),proficiencyBonus:Number(l[2]),
            features:l[3] ? rows(db,"SELECT CAST(value AS BLOB) FROM class_progression_features WHERE pack_id=? AND local_id=? AND level_position=? ORDER BY position",[...key,l[0]]).map(v => str(v[0])) : undefined,
            values:l[4] ? Object.fromEntries(rows(db,"SELECT CAST(key AS BLOB),CAST(text_value AS BLOB),number_value FROM class_progression_values WHERE pack_id=? AND local_id=? AND level_position=? ORDER BY position",[...key,l[0]]).map(v => [str(v[0]),v[1] === null ? Number(v[2]) : str(v[1])])) : undefined }))
    } : undefined;
    const common = present({ dice:str(r[1]),content:optional(r[2]),progression });
    return r[0] === "subclass" ? subclassDataSchema.parse(present({ ...common,parentId:str(r[3]),archetypeType:r[4] === null ? undefined : {name:str(r[4]),order:Number(r[5])} })) : classDataSchema.parse(common);
}
