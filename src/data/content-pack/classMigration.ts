import type { Database } from "sql.js";
export function migrateClassSchema(db: Database): void {
    for (const table of ["classes", "subclasses"]) {
        db.run(`ALTER TABLE ${table} ADD COLUMN dice_text TEXT`);
        db.run(`ALTER TABLE ${table} ADD COLUMN has_progression INTEGER NOT NULL DEFAULT 0 CHECK (has_progression IN (0,1))`);
    }
    db.run(`CREATE TABLE class_progression_columns (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, prefix TEXT, suffix TEXT, PRIMARY KEY(pack_id,local_id,position), FOREIGN KEY(pack_id,local_id) REFERENCES entities(pack_id,local_id) ON DELETE CASCADE)`);
    db.run(`CREATE TABLE class_progression_levels (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, position INTEGER NOT NULL, level REAL NOT NULL, proficiency REAL NOT NULL, has_features INTEGER NOT NULL, has_values INTEGER NOT NULL, PRIMARY KEY(pack_id,local_id,position), FOREIGN KEY(pack_id,local_id) REFERENCES entities(pack_id,local_id) ON DELETE CASCADE)`);
    db.run(`CREATE TABLE class_progression_features (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, level_position INTEGER NOT NULL, position INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(pack_id,local_id,level_position,position), FOREIGN KEY(pack_id,local_id,level_position) REFERENCES class_progression_levels(pack_id,local_id,position) ON DELETE CASCADE)`);
    db.run(`CREATE TABLE class_progression_values (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, level_position INTEGER NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, text_value TEXT, number_value REAL, PRIMARY KEY(pack_id,local_id,level_position,position), CHECK ((text_value IS NULL) <> (number_value IS NULL)), FOREIGN KEY(pack_id,local_id,level_position) REFERENCES class_progression_levels(pack_id,local_id,position) ON DELETE CASCADE)`);
}
