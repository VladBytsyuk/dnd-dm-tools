import type { Database } from "sql.js";

/** Called inside the schema migration transaction. */
export function migrateBackgroundSchema(db: Database): void {
    db.run(`ALTER TABLE backgrounds ADD COLUMN homebrew INTEGER CHECK (homebrew IN (0,1));
        ALTER TABLE backgrounds ADD COLUMN associated_markdown TEXT;
        ALTER TABLE backgrounds ADD COLUMN has_personalization_tables INTEGER NOT NULL DEFAULT 0 CHECK (has_personalization_tables IN (0,1));
        ALTER TABLE background_tables ADD COLUMN table_type TEXT NOT NULL DEFAULT '';
        CREATE TABLE background_table_rows (pack_id TEXT NOT NULL, local_id TEXT NOT NULL, table_position INTEGER NOT NULL,
            row_number INTEGER NOT NULL, PRIMARY KEY(pack_id,local_id,table_position,row_number),
            FOREIGN KEY(pack_id,local_id,table_position) REFERENCES background_tables(pack_id,local_id,table_position) ON DELETE CASCADE);`);
}
