import type { Database } from "sql.js";
export function migrateRaceSchema(db: Database): void {
    for (const table of ["races", "subraces"]) {
        db.run(`ALTER TABLE ${table} ADD COLUMN type_order REAL`);
        db.run(`ALTER TABLE ${table} ADD COLUMN group_name TEXT`);
        db.run(`ALTER TABLE ${table} ADD COLUMN group_order REAL`);
        db.run(`ALTER TABLE ${table} ADD COLUMN has_sections INTEGER NOT NULL DEFAULT 0 CHECK (has_sections IN (0,1))`);
    }
    db.run(`CREATE TABLE race_ordered_values (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, category TEXT NOT NULL, position INTEGER NOT NULL,
        text1 TEXT, text2 TEXT, text3 TEXT, number_value REAL, PRIMARY KEY(pack_id,local_id,category,position),
        FOREIGN KEY(pack_id,local_id) REFERENCES entities(pack_id,local_id) ON DELETE CASCADE)`);
}
