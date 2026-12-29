import type { Database, SqlValue } from "sql.js";
import type { BackgroundData } from "../../domain/content-pack/backgroundSchema";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bind = (value: SqlValue): SqlValue => typeof value === "string" && value.includes("\0") ? encoder.encode(value) : value;
const rows = (db: Database, sql: string, args: SqlValue[]) => (db.exec(sql, args.map(bind))[0]?.values ?? []).map(row => row.map(value => value instanceof Uint8Array ? decoder.decode(value) : value));
const optional = <T>(value: T | null): T | undefined => value === null ? undefined : value;

/** The common entity row must already exist. Caller owns the transaction. */
export function writeBackground(db: Database, packId: string, localId: string, data: BackgroundData): void {
    db.run(`INSERT INTO backgrounds(pack_id,local_id,starting_gold,tool_proficiency_text,language_text,feature_name,feature_description,personalization,description,homebrew,associated_markdown,has_personalization_tables)
        VALUES(?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),?,CAST(? AS TEXT),?)
        ON CONFLICT(pack_id,local_id) DO UPDATE SET starting_gold=excluded.starting_gold,tool_proficiency_text=excluded.tool_proficiency_text,
        language_text=excluded.language_text,feature_name=excluded.feature_name,feature_description=excluded.feature_description,
        personalization=excluded.personalization,description=excluded.description,homebrew=excluded.homebrew,
        associated_markdown=excluded.associated_markdown,has_personalization_tables=excluded.has_personalization_tables`,
        [packId,localId,data.startGold,data.toolOwnership,data.language ?? null,data.skillName ?? null,data.skillDescription ?? null,
            data.personalization ?? null,data.description,data.homebrew === undefined ? null : Number(data.homebrew),data.associatedMarkdown ?? null,Number(data.personalizationTables !== undefined)].map(bind));
    db.run("DELETE FROM background_grants WHERE pack_id=? AND local_id=?", [packId,localId]);
    for (const [category, values] of [["skill",data.skills],["equipment",data.equipments]] as const) values.forEach((value,position) =>
        db.run("INSERT INTO background_grants(pack_id,local_id,category,position,name) VALUES(?,?,?,?,CAST(? AS TEXT))", [packId,localId,category,position,bind(value)]));
    db.run("DELETE FROM background_tables WHERE pack_id=? AND local_id=?", [packId,localId]);
    data.personalizationTables?.forEach((table,position) => {
        db.run("INSERT INTO background_tables(pack_id,local_id,table_position,table_name,roll_formula,table_type) VALUES(?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT))", [packId,localId,position,bind(table.name),bind(table.formula),bind(table.type)]);
        const all = [table.thead,...table.tbody];
        all.forEach((row,index) => {
            const rowNumber = index - 1;
            db.run("INSERT INTO background_table_rows VALUES(?,?,?,?)", [packId,localId,position,rowNumber]);
            row.forEach((value,column) => db.run("INSERT INTO background_table_cells VALUES(?,?,?,?,?,CAST(? AS TEXT))", [packId,localId,position,rowNumber,column,bind(value)]));
        });
    });
}

export function readBackground(db: Database, packId: string, localId: string): BackgroundData | undefined {
    const key = [packId,localId];
    const row = rows(db, `SELECT starting_gold,CAST(tool_proficiency_text AS BLOB),CAST(language_text AS BLOB),CAST(feature_name AS BLOB),CAST(feature_description AS BLOB),CAST(personalization AS BLOB),CAST(description AS BLOB),homebrew,CAST(associated_markdown AS BLOB),has_personalization_tables FROM backgrounds WHERE pack_id=? AND local_id=?`, key)[0];
    if (!row) return undefined;
    const grants = (category: string) => rows(db,"SELECT CAST(name AS BLOB) FROM background_grants WHERE pack_id=? AND local_id=? AND category=? ORDER BY position", [...key,category]).map(value => String(value[0]));
    const tables = rows(db,"SELECT table_position,CAST(table_type AS BLOB),CAST(table_name AS BLOB),CAST(roll_formula AS BLOB) FROM background_tables WHERE pack_id=? AND local_id=? ORDER BY table_position",key).map(table => {
        const position = Number(table[0]);
        const tableRows = rows(db,"SELECT row_number FROM background_table_rows WHERE pack_id=? AND local_id=? AND table_position=? ORDER BY row_number",[...key,position]).map(r => Number(r[0]));
        const values = (index: number) => rows(db,"SELECT CAST(value AS BLOB) FROM background_table_cells WHERE pack_id=? AND local_id=? AND table_position=? AND row_number=? ORDER BY column_number",[...key,position,index]).map(r => String(r[0]));
        return { type: String(table[1]), name: String(table[2]), formula: String(table[3]), thead: values(-1), tbody: tableRows.filter(n => n >= 0).map(values) };
    });
    return { skills: grants("skill"), equipments: grants("equipment"), toolOwnership: String(row[1]), startGold: Number(row[0]), description: String(row[6]),
        ...(row[2] === null ? {} : { language: String(row[2]) }), ...(row[3] === null ? {} : { skillName: String(row[3]) }),
        ...(row[4] === null ? {} : { skillDescription: String(row[4]) }), ...(row[5] === null ? {} : { personalization: String(row[5]) }),
        ...(row[7] === null ? {} : { homebrew: Boolean(row[7]) }), ...(row[8] === null ? {} : { associatedMarkdown: String(row[8]) }),
        ...(row[9] ? { personalizationTables: tables } : {}) };
}
