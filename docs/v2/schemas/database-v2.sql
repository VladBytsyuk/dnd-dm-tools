-- D&D DM Tools 2.0, reference SQLite schema
PRAGMA foreign_keys = ON;

BEGIN;

CREATE TABLE packs (
    pack_id TEXT PRIMARY KEY NOT NULL,
    ruleset TEXT NOT NULL CHECK (ruleset IN ('2014', '2024')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    published_version INTEGER CHECK (published_version > 0),
    published_manifest_json TEXT CHECK (json_valid(published_manifest_json)),
    snapshot_path TEXT UNIQUE,
    snapshot_sha256 TEXT CHECK (length(snapshot_sha256) = 64),
    draft_metadata_json TEXT CHECK (json_valid(draft_metadata_json)),
    draft_generation INTEGER NOT NULL DEFAULT 0 CHECK (draft_generation >= 0),
    last_publish_operation_id TEXT,
    CHECK (
        (published_version IS NULL AND published_manifest_json IS NULL
            AND snapshot_path IS NULL AND snapshot_sha256 IS NULL
            AND draft_metadata_json IS NOT NULL AND last_publish_operation_id IS NULL)
        OR
        (published_version IS NOT NULL AND published_manifest_json IS NOT NULL
            AND snapshot_path IS NOT NULL AND snapshot_sha256 IS NOT NULL)
    )
);

CREATE INDEX packs_by_visibility ON packs (ruleset, enabled);

CREATE TABLE pack_publish_receipts (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    snapshot_path TEXT NOT NULL,
    snapshot_sha256 TEXT NOT NULL CHECK (length(snapshot_sha256) = 64),
    PRIMARY KEY (pack_id, operation_id)
);

CREATE TRIGGER packs_ruleset_immutable
BEFORE UPDATE OF ruleset ON packs WHEN NEW.ruleset <> OLD.ruleset
BEGIN
    SELECT RAISE(ABORT, 'A pack cannot change its edition');
END;

CREATE TABLE sources (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    source_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    code TEXT,
    PRIMARY KEY (pack_id, source_id)
);

CREATE UNIQUE INDEX sources_by_label ON sources (pack_id, name, coalesce(code, ''));

-- Identity, shared metadata and current local revision.
CREATE TABLE entities (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    local_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('spell', 'monster', 'weapon', 'armor', 'equipment', 'magic-item', 'background', 'feat', 'class', 'subclass', 'race', 'subrace', 'rule-group', 'rule', 'condition', 'adventure', 'scene', 'playlist', 'track', 'asset', 'note', 'encounter', 'character-sheet')),
    revision TEXT NOT NULL,
    name_ru TEXT,
    name_en TEXT,
    search_name_ru TEXT,
    search_name_en TEXT,
    source_id INTEGER,
    source_pages TEXT,
    source_group_name TEXT,
    source_group_code TEXT,
    source_homebrew INTEGER CHECK (source_homebrew IN (0,1)),
    CHECK ((source_group_name IS NULL) = (source_group_code IS NULL)),
    CHECK (source_id IS NOT NULL OR (source_pages IS NULL AND source_group_name IS NULL AND source_homebrew IS NULL)),
    CHECK (coalesce(trim(name_ru), '') <> '' OR coalesce(trim(name_en), '') <> ''),
    PRIMARY KEY (pack_id, local_id),
    UNIQUE (pack_id, local_id, kind),
    FOREIGN KEY (pack_id, source_id) REFERENCES sources (pack_id, source_id)
);

CREATE INDEX entities_by_type ON entities (kind, pack_id, local_id);
CREATE INDEX entities_by_name_ru ON entities (search_name_ru, pack_id, local_id);
CREATE INDEX entities_by_name_en ON entities (search_name_en, pack_id, local_id);
CREATE INDEX entities_by_source ON entities (pack_id, source_id);

-- Working content has one current copy. This table records the delta from the file.
CREATE TABLE entity_changes (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    local_id TEXT NOT NULL,
    change_kind TEXT NOT NULL CHECK (change_kind IN ('create', 'update', 'delete')),
    previous_change_kind TEXT CHECK (previous_change_kind IN ('create', 'update')),
    CHECK (change_kind = 'delete' OR previous_change_kind IS NULL),
    PRIMARY KEY (pack_id, local_id)
);

CREATE TABLE spells (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('spell') STORED,
    level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 9), school TEXT NOT NULL, additional_type TEXT,
    casting_time TEXT NOT NULL, range_text TEXT NOT NULL, duration TEXT NOT NULL,
    verbal INTEGER CHECK (verbal IN (0,1)), somatic INTEGER CHECK (somatic IN (0,1)), material TEXT,
    concentration INTEGER CHECK (concentration IN (0,1)), ritual INTEGER CHECK (ritual IN (0,1)), description TEXT NOT NULL, higher_levels TEXT,
    has_classes INTEGER NOT NULL DEFAULT 0 CHECK (has_classes IN (0,1)),
    has_subclasses INTEGER NOT NULL DEFAULT 0 CHECK (has_subclasses IN (0,1)),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE monsters (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('monster') STORED,
    creature_type TEXT, size TEXT, alignment TEXT, armor_class INTEGER, hit_points INTEGER, hit_dice TEXT,
    challenge_rating REAL CHECK (challenge_rating >= 0), experience INTEGER, proficiency_bonus INTEGER, passive_perception INTEGER,
    legendary_actions_count INTEGER, legendary_description TEXT, mythic_description TEXT, lair_description TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE weapons (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('weapon') STORED,
    weapon_type TEXT, weapon_type_order INTEGER, damage_dice TEXT, damage_bonus INTEGER, damage_type TEXT, range_normal INTEGER, range_long INTEGER,
    weight_lb REAL, price_cp INTEGER, price_text TEXT, description TEXT, special TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE armor (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('armor') STORED,
    armor_type TEXT, armor_type_order INTEGER, base_ac INTEGER, dexterity_bonus_max INTEGER, strength_requirement INTEGER,
    stealth_disadvantage INTEGER CHECK (stealth_disadvantage IN (0,1)), weight_lb REAL, price_cp INTEGER, price_text TEXT, ac_text TEXT, donning_time TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE equipment (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('equipment') STORED,
    weight_lb REAL, price_cp INTEGER, price_text TEXT, description TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE magic_items (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('magic-item') STORED,
    item_type TEXT, rarity TEXT, requires_attunement INTEGER CHECK (requires_attunement IN (0,1)), attunement TEXT,
    price_cp INTEGER, price_text TEXT, cost_dmg TEXT, cost_xge TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE backgrounds (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('background') STORED,
    starting_gold INTEGER, tool_proficiency_text TEXT, language_text TEXT, feature_name TEXT,
    feature_description TEXT, personalization TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE feats (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('feat') STORED,
    prerequisite_text TEXT, description TEXT, homebrew INTEGER CHECK (homebrew IN (0,1)),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE classes (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('class') STORED,
    hit_die INTEGER, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE subclasses (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('subclass') STORED,
    archetype_type TEXT, archetype_order INTEGER, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE races (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('race') STORED,
    creature_type TEXT, size TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE subraces (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('subrace') STORED,
    creature_type TEXT, size TEXT, description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE rule_groups (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('rule-group') STORED,
    sort_order REAL NOT NULL, description TEXT, group_text TEXT, icon TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE rules (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('rule') STORED,
    sort_order REAL, icon TEXT, description TEXT, group_text TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE conditions (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('condition') STORED,
    sort_order REAL, code TEXT, description TEXT, group_text TEXT, icon TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE adventures (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('adventure') STORED,
    description TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE scenes (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('scene') STORED,
    description TEXT,
    campaign_name TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE playlists (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('playlist') STORED,
    atmosphere TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE tracks (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('track') STORED,
    atmosphere TEXT, loop INTEGER NOT NULL CHECK (loop IN (0,1)),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE assets (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('asset') STORED,
    file_name TEXT NOT NULL, media_type TEXT NOT NULL, byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE notes (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('note') STORED,
    markdown TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE encounters (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('encounter') STORED,
    round INTEGER CHECK (round >= 1), active_participant_id TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE character_sheets (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    kind TEXT GENERATED ALWAYS AS ('character-sheet') STORED,
    external_lss_id TEXT, level INTEGER, player_name TEXT, experience INTEGER, armor_class INTEGER, proficiency_bonus INTEGER,
    hit_points INTEGER, hit_points_max INTEGER, temporary_hit_points INTEGER, initiative INTEGER, passive_perception INTEGER, background_text TEXT, race_text TEXT,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id, kind)
        REFERENCES entities (pack_id, local_id, kind) ON DELETE CASCADE
);

CREATE TABLE monster_abilities (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    ability TEXT NOT NULL, score INTEGER NOT NULL,
    PRIMARY KEY (pack_id, local_id, ability),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE monster_speeds (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    mode TEXT NOT NULL, feet INTEGER, qualifier TEXT,
    PRIMARY KEY (pack_id, local_id, mode),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE monster_proficiencies (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, name TEXT NOT NULL, modifier INTEGER,
    PRIMARY KEY (pack_id, local_id, category, name),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE monster_traits (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, name TEXT NOT NULL, detail TEXT,
    PRIMARY KEY (pack_id, local_id, category, name),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE monster_actions (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,
    PRIMARY KEY (pack_id, local_id, category, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE weapon_properties (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT, distance TEXT,
    PRIMARY KEY (pack_id, local_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES weapons (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE equipment_categories (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    position INTEGER NOT NULL, category TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES equipment (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE magic_item_options (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    position INTEGER NOT NULL, description TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES magic_items (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE background_grants (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,
    PRIMARY KEY (pack_id, local_id, category, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES backgrounds (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE background_tables (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    table_position INTEGER NOT NULL,
    table_name TEXT NOT NULL,
    roll_formula TEXT,
    PRIMARY KEY (pack_id, local_id, table_position),
    FOREIGN KEY (pack_id, local_id) REFERENCES backgrounds (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE background_table_cells (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    table_position INTEGER NOT NULL,
    row_number INTEGER NOT NULL,
    column_number INTEGER NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, table_position, row_number, column_number),
    FOREIGN KEY (pack_id, local_id, table_position)
        REFERENCES background_tables (pack_id, local_id, table_position) ON DELETE CASCADE
);

CREATE TABLE class_features (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    level INTEGER NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,
    PRIMARY KEY (pack_id, local_id, level, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES classes (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE subclass_features (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    level INTEGER NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,
    PRIMARY KEY (pack_id, local_id, level, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES subclasses (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE race_traits (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, modifier INTEGER, speed_feet INTEGER, description TEXT,
    PRIMARY KEY (pack_id, local_id, category, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES races (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE subrace_traits (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, modifier INTEGER, speed_feet INTEGER, description TEXT,
    PRIMARY KEY (pack_id, local_id, category, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES subraces (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE adventure_scenes (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    scene_pack_id TEXT NOT NULL, scene_local_id TEXT NOT NULL,
    position INTEGER NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
    PRIMARY KEY (pack_id, local_id, scene_pack_id, scene_local_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES adventures (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE playlist_items (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    item_id TEXT NOT NULL, position INTEGER NOT NULL, track_pack_id TEXT NOT NULL, track_local_id TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, item_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES playlists (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE encounter_participants (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    participant_id TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, side TEXT, initiative INTEGER,
    initiative_modifier INTEGER, hp_current INTEGER, hp_temporary INTEGER, hp_max INTEGER, armor_class INTEGER,
    passive_perception INTEGER, is_dead INTEGER CHECK (is_dead IN (0,1)), concentrating INTEGER CHECK (concentrating IN (0,1)), color_hex TEXT,
    PRIMARY KEY (pack_id, local_id, participant_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES encounters (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE character_tags (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, tag),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE character_stats (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, stat TEXT NOT NULL, score INTEGER, modifier INTEGER, proficiency INTEGER,
    PRIMARY KEY (pack_id, local_id, category, stat),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE character_resources (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    category TEXT NOT NULL, resource_id TEXT NOT NULL, name TEXT, value INTEGER, maximum INTEGER,
    PRIMARY KEY (pack_id, local_id, category, resource_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE character_classes (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    position INTEGER NOT NULL, name TEXT, level INTEGER,
    PRIMARY KEY (pack_id, local_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE
);

CREATE TABLE character_text_sections (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    section TEXT NOT NULL, markdown TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, section),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE
);

-- Edition-specific extension. An edition change requires a distinct pack.
CREATE TABLE weapon_masteries_2024 (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    mastery_code TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES weapons (pack_id, local_id) ON DELETE CASCADE
);

CREATE TRIGGER weapon_mastery_insert_edition
BEFORE INSERT ON weapon_masteries_2024
WHEN (SELECT ruleset FROM packs WHERE pack_id = NEW.pack_id) <> '2024'
BEGIN
    SELECT RAISE(ABORT, 'Weapon mastery requires edition 2024');
END;

CREATE TRIGGER weapon_mastery_update_edition
BEFORE UPDATE OF pack_id ON weapon_masteries_2024
WHEN (SELECT ruleset FROM packs WHERE pack_id = NEW.pack_id) <> '2024'
BEGIN
    SELECT RAISE(ABORT, 'Weapon mastery requires edition 2024');
END;

CREATE TABLE adventure_edges (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    edge_id TEXT NOT NULL,
    from_pack_id TEXT NOT NULL,
    from_local_id TEXT NOT NULL,
    to_pack_id TEXT NOT NULL,
    to_local_id TEXT NOT NULL,
    from_side TEXT CHECK (from_side IN ('left', 'right', 'top', 'bottom')),
    to_side TEXT CHECK (to_side IN ('left', 'right', 'top', 'bottom')),
    PRIMARY KEY (pack_id, local_id, edge_id),
    FOREIGN KEY (pack_id, local_id, from_pack_id, from_local_id)
        REFERENCES adventure_scenes (pack_id, local_id, scene_pack_id, scene_local_id) ON DELETE CASCADE,
    FOREIGN KEY (pack_id, local_id, to_pack_id, to_local_id)
        REFERENCES adventure_scenes (pack_id, local_id, scene_pack_id, scene_local_id) ON DELETE CASCADE
);

CREATE TABLE encounter_participant_values (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    category TEXT NOT NULL,
    value_id TEXT NOT NULL,
    label TEXT,
    current_value INTEGER,
    maximum INTEGER,
    PRIMARY KEY (pack_id, local_id, participant_id, category, value_id),
    FOREIGN KEY (pack_id, local_id, participant_id)
        REFERENCES encounter_participants (pack_id, local_id, participant_id) ON DELETE CASCADE
);

CREATE TABLE encounter_participant_conditions (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    condition_pack_id TEXT NOT NULL,
    condition_local_id TEXT NOT NULL,
    expires_on_round INTEGER,
    PRIMARY KEY (pack_id, local_id, participant_id, condition_pack_id, condition_local_id),
    FOREIGN KEY (pack_id, local_id, participant_id)
        REFERENCES encounter_participants (pack_id, local_id, participant_id) ON DELETE CASCADE
);

CREATE TABLE draft_assets (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    blob_path TEXT NOT NULL UNIQUE,
    byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES assets (pack_id, local_id) ON DELETE CASCADE
);

-- Typed links whose targets may be outside the installed set.
CREATE TABLE entity_refs (
    from_pack_id TEXT NOT NULL,
    from_local_id TEXT NOT NULL,
    role TEXT NOT NULL,
    field_path TEXT NOT NULL,
    ordinal INTEGER NOT NULL DEFAULT 0 CHECK (ordinal >= 0),
    to_pack_id TEXT NOT NULL,
    to_local_id TEXT NOT NULL,
    label TEXT,
    icon TEXT,
    class TEXT,
    PRIMARY KEY (from_pack_id, from_local_id, field_path),
    FOREIGN KEY (from_pack_id, from_local_id) REFERENCES entities (pack_id, local_id) ON DELETE CASCADE
);

CREATE INDEX entity_refs_by_target ON entity_refs (role, to_pack_id, to_local_id, from_pack_id, from_local_id);
CREATE INDEX entity_refs_by_inbound_target ON entity_refs (to_pack_id, to_local_id);
CREATE INDEX entity_refs_by_source_role ON entity_refs (from_pack_id, from_local_id, role, ordinal);
CREATE INDEX spells_by_level_school ON spells (level, school, pack_id, local_id);
CREATE INDEX monsters_by_type_cr ON monsters (creature_type, challenge_rating, pack_id, local_id);
CREATE INDEX monsters_by_cr ON monsters (challenge_rating, pack_id, local_id);
CREATE INDEX weapons_by_damage_type ON weapons (damage_type, pack_id, local_id);
CREATE INDEX magic_items_by_rarity ON magic_items (rarity, pack_id, local_id);
CREATE INDEX masteries_by_code ON weapon_masteries_2024 (mastery_code, pack_id, local_id);
CREATE INDEX monster_traits_by_name ON monster_traits (category, name, pack_id, local_id);
CREATE INDEX equipment_categories_by_name ON equipment_categories (category, pack_id, local_id);
CREATE INDEX playlist_items_by_position ON playlist_items (pack_id, local_id, position);
CREATE INDEX adventure_scenes_by_position ON adventure_scenes (pack_id, local_id, position);

CREATE VIEW entity_link_targets AS
    SELECT from_pack_id, from_local_id, to_pack_id, to_local_id, field_path FROM entity_refs
    UNION ALL
    SELECT pack_id, local_id, scene_pack_id, scene_local_id, 'scenes[' || position || '].sceneId' FROM adventure_scenes
    UNION ALL
    SELECT pack_id, local_id, track_pack_id, track_local_id, 'playlist.items[' || item_id || '].trackId' FROM playlist_items
    UNION ALL
    SELECT pack_id, local_id, condition_pack_id, condition_local_id,
           'participants[' || participant_id || '].conditions[' || condition_pack_id || ':' || condition_local_id || ']'
    FROM encounter_participant_conditions;

-- Installed content includes disabled packs and both editions.
CREATE VIEW entity_delete_blockers AS
    SELECT l.*, coalesce(e.name_ru, e.name_en) AS source_name
    FROM entity_link_targets AS l
    JOIN entities AS e ON e.pack_id = l.from_pack_id AND e.local_id = l.from_local_id
    WHERE (l.from_pack_id <> l.to_pack_id OR l.from_local_id <> l.to_local_id)
      AND NOT EXISTS (
          SELECT 1 FROM entity_changes AS d
          WHERE d.pack_id = l.from_pack_id AND d.local_id = l.from_local_id AND d.change_kind = 'delete'
      );

CREATE VIEW pending_deletion_blockers AS
    SELECT l.*, coalesce(e.name_ru, e.name_en) AS source_name
    FROM entity_changes AS target
    JOIN entity_link_targets AS l ON l.to_pack_id = target.pack_id AND l.to_local_id = target.local_id
    JOIN entities AS e ON e.pack_id = l.from_pack_id AND e.local_id = l.from_local_id
    WHERE target.change_kind = 'delete'
      AND NOT EXISTS (
          SELECT 1 FROM entity_changes AS source
          WHERE source.pack_id = target.pack_id AND source.pack_id = l.from_pack_id
            AND source.local_id = l.from_local_id AND source.change_kind = 'delete'
      );

CREATE VIEW pack_dependencies AS
    SELECT DISTINCT from_pack_id AS pack_id, to_pack_id AS dependency_id
    FROM entity_link_targets
    WHERE from_pack_id <> to_pack_id
      AND NOT EXISTS (
          SELECT 1 FROM entity_changes AS d
          WHERE d.pack_id = from_pack_id AND d.local_id = from_local_id AND d.change_kind = 'delete'
      );

CREATE TABLE catalog_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    active_ruleset TEXT NOT NULL CHECK (active_ruleset IN ('2014', '2024'))
);

INSERT INTO catalog_settings (id, active_ruleset) VALUES (1, '2024');

CREATE VIEW catalog_entities AS
    SELECT e.*, e.pack_id || ':' || e.local_id AS entity_id, p.ruleset
    FROM entities AS e
    JOIN packs AS p USING (pack_id)
    JOIN catalog_settings AS s ON s.id = 1
    WHERE p.enabled = 1 AND p.ruleset = s.active_ruleset
      AND NOT EXISTS (
          SELECT 1 FROM entity_changes AS d
          WHERE d.pack_id = e.pack_id AND d.local_id = e.local_id AND d.change_kind = 'delete'
      );

CREATE TABLE favorites (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (pack_id, local_id)
);

CREATE TABLE mcp_operations (
    operation_id TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL,
    data TEXT NOT NULL CHECK (json_valid(data))
);

-- catalog-v2-extensions-begin
ALTER TABLE magic_items ADD COLUMN item_type_order REAL;
ALTER TABLE magic_items ADD COLUMN rarity_type TEXT;
ALTER TABLE magic_items ADD COLUMN rarity_name TEXT;
ALTER TABLE magic_items ADD COLUMN rarity_short TEXT;
ALTER TABLE magic_items ADD COLUMN homebrew INTEGER CHECK(homebrew IN (0,1));
ALTER TABLE magic_items ADD COLUMN price_dmg TEXT;
ALTER TABLE magic_items ADD COLUMN price_xge TEXT;
ALTER TABLE magic_items ADD COLUMN has_cost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE magic_items ADD COLUMN has_detail_type INTEGER NOT NULL DEFAULT 0;
ALTER TABLE magic_items ADD COLUMN has_images INTEGER NOT NULL DEFAULT 0;
ALTER TABLE magic_items ADD COLUMN has_options INTEGER NOT NULL DEFAULT 0;
CREATE TABLE magic_item_detail_types (pack_id TEXT NOT NULL,local_id TEXT NOT NULL,position INTEGER NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,PRIMARY KEY(pack_id,local_id,position),FOREIGN KEY(pack_id,local_id) REFERENCES magic_items(pack_id,local_id) ON DELETE CASCADE);
ALTER TABLE races ADD COLUMN type_order REAL;
ALTER TABLE races ADD COLUMN group_name TEXT;
ALTER TABLE races ADD COLUMN group_order REAL;
ALTER TABLE races ADD COLUMN has_sections INTEGER NOT NULL DEFAULT 0 CHECK (has_sections IN (0,1));
ALTER TABLE subraces ADD COLUMN type_order REAL;
ALTER TABLE subraces ADD COLUMN group_name TEXT;
ALTER TABLE subraces ADD COLUMN group_order REAL;
ALTER TABLE subraces ADD COLUMN has_sections INTEGER NOT NULL DEFAULT 0 CHECK (has_sections IN (0,1));
CREATE TABLE race_ordered_values (pack_id TEXT NOT NULL,local_id TEXT NOT NULL,category TEXT NOT NULL,position INTEGER NOT NULL,text1 TEXT,text2 TEXT,text3 TEXT,number_value REAL,PRIMARY KEY(pack_id,local_id,category,position),FOREIGN KEY(pack_id,local_id) REFERENCES entities(pack_id,local_id) ON DELETE CASCADE);

ALTER TABLE monsters ADD COLUMN type_order INTEGER;
ALTER TABLE monsters ADD COLUMN type_is_object INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monsters ADD COLUMN challenge_text TEXT;
ALTER TABLE monsters ADD COLUMN size_ru TEXT;
ALTER TABLE monsters ADD COLUMN size_en TEXT;
ALTER TABLE monsters ADD COLUMN size_cell TEXT;
ALTER TABLE monsters ADD COLUMN proficiency_text TEXT;
ALTER TABLE monsters ADD COLUMN passive_text TEXT;
ALTER TABLE monsters ADD COLUMN hit_formula TEXT;
ALTER TABLE monsters ADD COLUMN hit_sign TEXT;
ALTER TABLE monsters ADD COLUMN hit_bonus REAL;
ALTER TABLE monsters ADD COLUMN hit_text TEXT;
ALTER TABLE monsters ADD COLUMN mythic_actions_count REAL;
ALTER TABLE monsters ADD COLUMN lair_action TEXT;
ALTER TABLE monsters ADD COLUMN lair_effect TEXT;
ALTER TABLE monsters ADD COLUMN presence_flags INTEGER NOT NULL DEFAULT 0;
CREATE TABLE monster_ordered_values (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, category TEXT NOT NULL, position INTEGER NOT NULL,
    name TEXT, value_text TEXT, value_number REAL, value_kind TEXT CHECK (value_kind IN ('text','number')),
    auxiliary TEXT, extra TEXT, PRIMARY KEY (pack_id, local_id, category, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES monsters (pack_id, local_id) ON DELETE CASCADE
);
CREATE INDEX monster_ordered_values_search ON monster_ordered_values (category, name, pack_id, local_id);
ALTER TABLE backgrounds ADD COLUMN homebrew INTEGER CHECK (homebrew IN (0,1));
ALTER TABLE backgrounds ADD COLUMN associated_markdown TEXT;
ALTER TABLE backgrounds ADD COLUMN has_personalization_tables INTEGER NOT NULL DEFAULT 0 CHECK (has_personalization_tables IN (0,1));
ALTER TABLE background_tables ADD COLUMN table_type TEXT NOT NULL DEFAULT '';
CREATE TABLE background_table_rows (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, table_position INTEGER NOT NULL, row_number INTEGER NOT NULL,
    PRIMARY KEY (pack_id, local_id, table_position, row_number),
    FOREIGN KEY (pack_id, local_id, table_position) REFERENCES background_tables (pack_id, local_id, table_position) ON DELETE CASCADE
);
ALTER TABLE classes ADD COLUMN dice_text TEXT;
ALTER TABLE classes ADD COLUMN has_progression INTEGER NOT NULL DEFAULT 0 CHECK (has_progression IN (0,1));
ALTER TABLE subclasses ADD COLUMN dice_text TEXT;
ALTER TABLE subclasses ADD COLUMN has_progression INTEGER NOT NULL DEFAULT 0 CHECK (has_progression IN (0,1));
CREATE TABLE class_progression_columns (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, prefix TEXT, suffix TEXT,
    PRIMARY KEY (pack_id, local_id, position), FOREIGN KEY (pack_id, local_id) REFERENCES entities (pack_id, local_id) ON DELETE CASCADE
);
CREATE TABLE class_progression_levels (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, position INTEGER NOT NULL, level REAL NOT NULL, proficiency REAL NOT NULL,
    has_features INTEGER NOT NULL, has_values INTEGER NOT NULL, PRIMARY KEY (pack_id, local_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES entities (pack_id, local_id) ON DELETE CASCADE
);
CREATE TABLE class_progression_features (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, level_position INTEGER NOT NULL, position INTEGER NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id, level_position, position),
    FOREIGN KEY (pack_id, local_id, level_position) REFERENCES class_progression_levels (pack_id, local_id, position) ON DELETE CASCADE
);
CREATE TABLE class_progression_values (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL, level_position INTEGER NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL,
    text_value TEXT, number_value REAL, PRIMARY KEY (pack_id, local_id, level_position, position),
    CHECK ((text_value IS NULL) <> (number_value IS NULL)),
    FOREIGN KEY (pack_id, local_id, level_position) REFERENCES class_progression_levels (pack_id, local_id, position) ON DELETE CASCADE
);
-- catalog-v2-extensions-end

PRAGMA user_version = 2;

COMMIT;

-- campaign-v3-extensions-begin
ALTER TABLE adventures ADD COLUMN campaign_name TEXT;
ALTER TABLE adventure_edges ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE encounter_participants ADD COLUMN has_spell_slots INTEGER NOT NULL DEFAULT 0 CHECK (has_spell_slots IN (0,1));
ALTER TABLE encounter_participants ADD COLUMN has_resources INTEGER NOT NULL DEFAULT 0 CHECK (has_resources IN (0,1));
ALTER TABLE encounter_participant_conditions ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE encounter_participant_values ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE character_tags ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE character_classes ADD COLUMN subclass_name TEXT;
ALTER TABLE character_classes ADD COLUMN class_entity_id TEXT;
ALTER TABLE character_classes ADD COLUMN subclass_entity_id TEXT;
ALTER TABLE character_stats ADD COLUMN display_name TEXT;
ALTER TABLE character_stats ADD COLUMN base_ability TEXT;
ALTER TABLE character_text_sections ADD COLUMN editor_id TEXT;
ALTER TABLE character_text_sections ADD COLUMN is_hidden INTEGER CHECK (is_hidden IN (0,1));

-- A snapshot is a typed tree. Child keys belong to object parents and positions preserve arrays.
-- Store empty containers and null as individual rows to preserve their difference from absent fields.
CREATE TABLE character_snapshot_nodes (
    pack_id TEXT NOT NULL, local_id TEXT NOT NULL,
    node_id INTEGER NOT NULL, parent_node_id INTEGER, property TEXT,
    position INTEGER NOT NULL, value_type TEXT NOT NULL,
    text_value TEXT, number_value REAL,
    PRIMARY KEY (pack_id, local_id, node_id),
    UNIQUE (pack_id, local_id, parent_node_id, position),
    FOREIGN KEY (pack_id, local_id) REFERENCES character_sheets (pack_id, local_id) ON DELETE CASCADE,
    FOREIGN KEY (pack_id, local_id, parent_node_id)
        REFERENCES character_snapshot_nodes (pack_id, local_id, node_id) ON DELETE CASCADE,
    CHECK (
        (value_type IN ('object','array','null') AND text_value IS NULL AND number_value IS NULL)
        OR (value_type = 'string' AND text_value IS NOT NULL AND number_value IS NULL)
        OR (value_type = 'number' AND text_value IS NULL AND number_value IS NOT NULL)
        OR (value_type = 'boolean' AND text_value IS NULL AND number_value IN (0, 1))
    )
);
PRAGMA user_version = 3;
-- campaign-v3-extensions-end
