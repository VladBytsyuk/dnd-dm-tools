import type { Database } from "sql.js";
export function migrateArtifactSchema(db: Database): void {
    for (const col of ["item_type_order REAL", "rarity_type TEXT", "rarity_name TEXT", "rarity_short TEXT", "homebrew INTEGER CHECK(homebrew IN (0,1))", "price_dmg TEXT", "price_xge TEXT", "has_cost INTEGER NOT NULL DEFAULT 0", "has_detail_type INTEGER NOT NULL DEFAULT 0", "has_images INTEGER NOT NULL DEFAULT 0", "has_options INTEGER NOT NULL DEFAULT 0"]) db.run(`ALTER TABLE magic_items ADD COLUMN ${col}`);
    db.run(`CREATE TABLE magic_item_detail_types (pack_id TEXT NOT NULL,local_id TEXT NOT NULL,position INTEGER NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,PRIMARY KEY(pack_id,local_id,position),FOREIGN KEY(pack_id,local_id) REFERENCES magic_items(pack_id,local_id) ON DELETE CASCADE)`);
}
