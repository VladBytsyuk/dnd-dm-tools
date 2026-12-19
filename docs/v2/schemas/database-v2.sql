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

CREATE TABLE published_entities (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    local_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    revision TEXT NOT NULL,
    entity_json TEXT NOT NULL CHECK (json_valid(entity_json)),
    small_json TEXT NOT NULL CHECK (json_valid(small_json)),
    search_name TEXT NOT NULL,
    PRIMARY KEY (pack_id, local_id)
);

CREATE INDEX published_entities_by_kind ON published_entities (pack_id, kind, search_name);

CREATE TABLE draft_entities (
    pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    local_id TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    kind TEXT NOT NULL,
    revision TEXT NOT NULL,
    entity_json TEXT CHECK (json_valid(entity_json)),
    small_json TEXT CHECK (json_valid(small_json)),
    search_name TEXT,
    PRIMARY KEY (pack_id, local_id),
    CHECK (
        (op = 'upsert' AND entity_json IS NOT NULL AND small_json IS NOT NULL AND search_name IS NOT NULL)
        OR
        (op = 'delete' AND entity_json IS NULL AND small_json IS NULL AND search_name IS NULL)
    )
);

CREATE INDEX draft_entities_by_kind ON draft_entities (pack_id, kind, search_name) WHERE op = 'upsert';

CREATE TABLE draft_assets (
    pack_id TEXT NOT NULL,
    local_id TEXT NOT NULL,
    blob_path TEXT NOT NULL UNIQUE,
    byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    PRIMARY KEY (pack_id, local_id),
    FOREIGN KEY (pack_id, local_id) REFERENCES draft_entities (pack_id, local_id) ON DELETE CASCADE
);

-- Targets can be outside the installed or enabled set.
CREATE TABLE entity_refs (
    from_pack_id TEXT NOT NULL REFERENCES packs (pack_id) ON DELETE CASCADE,
    from_local_id TEXT NOT NULL,
    field_path TEXT NOT NULL,
    to_pack_id TEXT NOT NULL,
    to_local_id TEXT NOT NULL,
    expected_kind TEXT,
    PRIMARY KEY (from_pack_id, from_local_id, field_path)
);

CREATE INDEX entity_refs_by_target ON entity_refs (to_pack_id, to_local_id);

CREATE VIEW pack_dependencies AS
    SELECT DISTINCT from_pack_id AS pack_id, to_pack_id AS dependency_id
    FROM entity_refs
    WHERE from_pack_id <> to_pack_id;

CREATE TABLE catalog_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    active_ruleset TEXT NOT NULL CHECK (active_ruleset IN ('2014', '2024'))
);

INSERT INTO catalog_settings (id, active_ruleset) VALUES (1, '2024');

CREATE VIEW effective_entities AS
    SELECT p.pack_id, p.local_id, p.pack_id || ':' || p.local_id AS entity_id,
           p.kind, p.revision, p.entity_json, p.small_json, p.search_name, 0 AS is_draft
    FROM published_entities AS p
    WHERE NOT EXISTS (
        SELECT 1 FROM draft_entities AS d WHERE d.pack_id = p.pack_id AND d.local_id = p.local_id
    )
    UNION ALL
    SELECT d.pack_id, d.local_id, d.pack_id || ':' || d.local_id,
           d.kind, d.revision, d.entity_json, d.small_json, d.search_name, 1
    FROM draft_entities AS d
    WHERE d.op = 'upsert';

CREATE VIEW catalog_entities AS
    SELECT e.*, p.ruleset
    FROM effective_entities AS e
    JOIN packs AS p USING (pack_id)
    JOIN catalog_settings AS s ON s.id = 1
    WHERE p.enabled = 1 AND p.ruleset = s.active_ruleset;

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

PRAGMA user_version = 1;

COMMIT;
