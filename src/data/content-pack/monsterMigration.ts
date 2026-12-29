import type { Database } from "sql.js";

/** Extend the v1 monster tables before enabling the monster pack payload. */
export function migrateMonsterSchema(db: Database): void {
    for (const column of [
        "type_order INTEGER", "type_is_object INTEGER NOT NULL DEFAULT 0", "challenge_text TEXT",
        "size_ru TEXT", "size_en TEXT", "size_cell TEXT", "proficiency_text TEXT", "passive_text TEXT",
        "hit_formula TEXT", "hit_sign TEXT", "hit_bonus REAL", "hit_text TEXT", "mythic_actions_count REAL",
        "lair_action TEXT", "lair_effect TEXT", "presence_flags INTEGER NOT NULL DEFAULT 0",
    ]) db.run(`ALTER TABLE monsters ADD COLUMN ${column}`);
    db.run(`CREATE TABLE monster_ordered_values (
        pack_id TEXT NOT NULL, local_id TEXT NOT NULL, category TEXT NOT NULL, position INTEGER NOT NULL,
        name TEXT, value_text TEXT, value_number REAL, value_kind TEXT CHECK (value_kind IN ('text','number')),
        auxiliary TEXT, extra TEXT,
        PRIMARY KEY (pack_id, local_id, category, position),
        FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
    )`);
    db.run(`CREATE INDEX monster_ordered_values_search ON monster_ordered_values (category, name, pack_id, local_id)`);
}
