import type { Database, SqlValue } from "sql.js";
import { referencesOf } from "../../domain/content-pack/references";
import type { PackEntity } from "../../domain/content-pack/schemas";

type Key = [packId: string, localId: string];
type Source = NonNullable<PackEntity["source"]>;
type ClassLink = NonNullable<Extract<PackEntity, { kind: "spell" }>["data"]["classes"]>[number];

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

interface EntityRow {
    pack_id: string;
    local_id: string;
    kind: PackEntity["kind"];
    name_ru: string | null;
    name_en: string | null;
    source_name: string | null;
    source_code: string | null;
    source_pages: string | null;
    source_group_name: string | null;
    source_group_code: string | null;
    source_homebrew: number | null;
    level: number;
    school: string;
    additional_type: string | null;
    casting_time: string;
    range_text: string;
    duration: string;
    verbal: number | null;
    somatic: number | null;
    material: string | null;
    concentration: number | null;
    ritual: number | null;
    spell_description: string;
    higher_levels: string | null;
    has_classes: number;
    has_subclasses: number;
    scene_description: string | null;
    campaign_name: string | null;
    markdown: string;
    atmosphere: string | null;
    loop: number;
    file_name: string;
    media_type: string;
    byte_length: number;
    references_json: string;
}

interface LinkRow {
    role: string;
    entityId: string;
    label: string | null;
    icon: string | null;
    class: string | null;
}

function splitId(entityId: string): Key {
    const separator = entityId.indexOf(":");
    return [entityId.slice(0, separator), entityId.slice(separator + 1)];
}

function normalizedName(value: string): string {
    return value.normalize("NFKC").toLowerCase();
}

function present<T extends object>(value: T): T {
    const result = { ...value };
    for (const key of Object.keys(result) as (keyof T)[]) {
        if (result[key] === undefined) delete result[key];
    }
    return result;
}

function flag(value: number | null): boolean | undefined {
    return value === null ? undefined : Boolean(value);
}

function sqlFlag(value?: boolean): number | null {
    return value === undefined ? null : Number(value);
}

// SQL.js uses null-terminated strings at its JS boundary. Cast textual bytes
// inside SQLite so a literal NUL survives both parameter binding and reads.
function sqlText(value: SqlValue): SqlValue {
    return typeof value === "string" && value.includes("\0") ? encoder.encode(value) : value;
}

function toEntity(row: EntityRow): PackEntity {
    const source: Source | undefined = row.source_name === null ? undefined : present({
        name: row.source_name,
        code: row.source_code ?? undefined,
        pages: row.source_pages ?? undefined,
        group: row.source_group_name === null ? undefined : {
            name: row.source_group_name,
            code: row.source_group_code!,
        },
        homebrew: flag(row.source_homebrew),
    });

    const shared = present({
        entityId: `${row.pack_id}:${row.local_id}`,
        name: present({ ru: row.name_ru ?? undefined, en: row.name_en ?? undefined }),
        source,
    });

    const refs = JSON.parse(row.references_json) as LinkRow[];
    const byRole = (role: string) => refs.filter(ref => ref.role === role);
    const classLinks = (role: string): ClassLink[] => byRole(role).map(ref => present({
        entityId: ref.entityId,
        label: ref.label ?? undefined,
        icon: ref.icon ?? undefined,
        class: ref.class ?? undefined,
    }));

    switch (row.kind) {
        case "spell":
            return { ...shared, kind: row.kind, data: present({
                level: row.level, school: row.school, additionalType: row.additional_type ?? undefined,
                components: present({ v: flag(row.verbal), s: flag(row.somatic), m: row.material ?? undefined }),
                time: row.casting_time, range: row.range_text, duration: row.duration,
                concentration: flag(row.concentration), ritual: flag(row.ritual),
                description: row.spell_description, upper: row.higher_levels ?? undefined,
                classes: row.has_classes ? classLinks("spell.class") : undefined,
                subclasses: row.has_subclasses ? classLinks("spell.subclass") : undefined,
            }) };
        case "scene":
            return { ...shared, kind: row.kind, data: present({
                description: row.scene_description ?? undefined,
                campaignName: row.campaign_name ?? undefined,
                noteId: byRole("scene.note")[0]?.entityId,
                trackId: byRole("scene.track")[0]?.entityId,
                encounterIds: byRole("scene.encounter").map(ref => ref.entityId),
            }) };
        case "note":
            return { ...shared, kind: row.kind, data: { markdown: row.markdown } };
        case "track":
            return { ...shared, kind: row.kind, data: present({
                atmosphere: row.atmosphere ?? undefined,
                loop: Boolean(row.loop),
                normalAudioId: byRole("track.normal-audio")[0]?.entityId,
                combatAudioId: byRole("track.combat-audio")[0]?.entityId,
            }) };
        case "asset":
            return { ...shared, kind: row.kind, data: {
                fileName: row.file_name,
                mediaType: row.media_type,
                byteLength: row.byte_length,
            } };
    }
}

function readRows(db: Database, from: "entities" | "catalog_entities", where: string[], values: SqlValue[]): PackEntity[] {
    const stmt = db.prepare(`
        SELECT e.pack_id, e.local_id, e.kind,
               CAST(e.name_ru AS BLOB) AS name_ru, CAST(e.name_en AS BLOB) AS name_en,
               CAST(e.source_pages AS BLOB) AS source_pages,
               CAST(e.source_group_name AS BLOB) AS source_group_name,
               CAST(e.source_group_code AS BLOB) AS source_group_code, e.source_homebrew,
               CAST(src.name AS BLOB) AS source_name, CAST(src.code AS BLOB) AS source_code,
               sp.level, CAST(sp.school AS BLOB) AS school, CAST(sp.additional_type AS BLOB) AS additional_type,
               CAST(sp.casting_time AS BLOB) AS casting_time, CAST(sp.range_text AS BLOB) AS range_text,
               CAST(sp.duration AS BLOB) AS duration, sp.verbal, sp.somatic, CAST(sp.material AS BLOB) AS material,
               sp.concentration, sp.ritual, CAST(sp.description AS BLOB) AS spell_description,
               CAST(sp.higher_levels AS BLOB) AS higher_levels, sp.has_classes, sp.has_subclasses,
               CAST(sc.description AS BLOB) AS scene_description, CAST(sc.campaign_name AS BLOB) AS campaign_name,
               CAST(n.markdown AS BLOB) AS markdown, CAST(t.atmosphere AS BLOB) AS atmosphere, t.loop,
               CAST(a.file_name AS BLOB) AS file_name, a.media_type, a.byte_length,
               (
                   SELECT json_group_array(json_object(
                       'role', role, 'entityId', to_pack_id || ':' || to_local_id,
                       'label', label, 'icon', icon, 'class', class
                   ))
                   FROM (
                       SELECT role, to_pack_id, to_local_id, label, icon, class
                       FROM entity_refs AS ref
                       WHERE ref.from_pack_id = e.pack_id AND ref.from_local_id = e.local_id
                         AND ref.role NOT IN ('markdown.link', 'markdown.embed')
                       ORDER BY ref.role, ref.ordinal
                   )
               ) AS references_json
        FROM ${from} AS e
        LEFT JOIN sources AS src ON src.pack_id = e.pack_id AND src.source_id = e.source_id
        LEFT JOIN spells AS sp USING (pack_id, local_id)
        LEFT JOIN scenes AS sc USING (pack_id, local_id)
        LEFT JOIN notes AS n USING (pack_id, local_id)
        LEFT JOIN tracks AS t USING (pack_id, local_id)
        LEFT JOIN assets AS a USING (pack_id, local_id)
        WHERE e.kind IN ('spell','scene','note','track','asset')
          ${where.map(condition => `AND (${condition})`).join("\n")}
        ORDER BY e.pack_id, e.local_id
    `);
    try {
        stmt.bind(values.map(sqlText));
        const entities: PackEntity[] = [];
        while (stmt.step()) {
            const row = stmt.getAsObject();
            for (const key of Object.keys(row)) {
                const value = row[key];
                if (value instanceof Uint8Array) row[key] = decoder.decode(value);
            }
            entities.push(toEntity(row as unknown as EntityRow));
        }
        return entities;
    } finally {
        stmt.free();
    }
}

export function readEntity(db: Database, entityId: string): PackEntity | undefined {
    return readRows(db, "entities", ["e.pack_id = ? AND e.local_id = ?"], splitId(entityId))[0];
}

export function readPackEntities(db: Database, packId: string): PackEntity[] {
    return readRows(db, "entities", [
        "e.pack_id = ?",
        `NOT EXISTS (
            SELECT 1 FROM entity_changes AS d
            WHERE d.pack_id = e.pack_id AND d.local_id = e.local_id AND d.change_kind = 'delete'
        )`,
    ], [packId]);
}

export interface CatalogFilter {
    kind?: PackEntity["kind"];
    minLevel?: number;
    maxLevel?: number;
    school?: string;
    source?: string;
    search?: string;
    classId?: string;
    levels?: readonly number[];
    schools?: readonly string[];
    sources?: readonly string[];
}

export function listCatalog(db: Database, filter: CatalogFilter = {}): PackEntity[] {
    const where: string[] = [];
    const values: SqlValue[] = [];
    function add(predicate: string, ...bindings: SqlValue[]) {
        where.push(predicate);
        values.push(...bindings);
    }
    function addSet(column: string, set: readonly SqlValue[] | undefined) {
        if (set?.length) {
            const bindings = set.map(value => typeof value === "string" ? "CAST(? AS TEXT)" : "?");
            add(`${column} IN (${bindings.join(", ")})`, ...set);
        }
    }

    if (filter.kind) add("e.kind = ?", filter.kind);
    if (filter.minLevel !== undefined) add("sp.level >= ?", filter.minLevel);
    if (filter.maxLevel !== undefined) add("sp.level <= ?", filter.maxLevel);
    if (filter.school !== undefined) add("sp.school = CAST(? AS TEXT)", filter.school);
    if (filter.source !== undefined) add("src.code = CAST(? AS TEXT) OR src.name = CAST(? AS TEXT)", filter.source, filter.source);
    if (filter.search) {
        const query = normalizedName(filter.search);
        add("instr(e.search_name_ru, CAST(? AS TEXT)) > 0 OR instr(e.search_name_en, CAST(? AS TEXT)) > 0", query, query);
    }
    if (filter.classId) {
        add(`EXISTS (
            SELECT 1 FROM entity_refs AS ref
            WHERE ref.from_pack_id = e.pack_id AND ref.from_local_id = e.local_id
              AND ref.role = 'spell.class' AND ref.to_pack_id = ? AND ref.to_local_id = ?
        )`, ...splitId(filter.classId));
    }
    addSet("sp.level", filter.levels);
    addSet("sp.school", filter.schools);
    addSet("coalesce(src.code, src.name)", filter.sources);
    return readRows(db, "catalog_entities", where, values);
}

function sourceId(db: Database, packId: string, source?: Source): number | null {
    if (!source) return null;
    const code = source.code ?? null;
    const query = "SELECT source_id FROM sources WHERE pack_id = ? AND name = CAST(? AS TEXT) AND code IS CAST(? AS TEXT)";
    const existing = db.exec(query, [packId, source.name, code].map(sqlText))[0]?.values[0][0];
    if (typeof existing === "number") return existing;

    const result = db.exec(`
        INSERT INTO sources (pack_id, source_id, name, code)
        SELECT ?, coalesce(max(source_id), 0) + 1, CAST(? AS TEXT), CAST(? AS TEXT) FROM sources WHERE pack_id = ?
        RETURNING source_id
    `, [packId, source.name, code, packId].map(sqlText));
    return result[0].values[0][0] as number;
}

function writeType(db: Database, key: Key, entity: PackEntity) {
    let table: "spells" | "scenes" | "notes" | "tracks" | "assets";
    let fields: Record<string, SqlValue>;
    switch (entity.kind) {
        case "spell": {
            const spell = entity.data;
            table = "spells";
            fields = {
                level: spell.level, school: spell.school, additional_type: spell.additionalType ?? null,
                casting_time: spell.time, range_text: spell.range, duration: spell.duration,
                verbal: sqlFlag(spell.components.v), somatic: sqlFlag(spell.components.s),
                material: spell.components.m ?? null,
                concentration: sqlFlag(spell.concentration), ritual: sqlFlag(spell.ritual),
                description: spell.description, higher_levels: spell.upper ?? null,
                has_classes: Number(spell.classes !== undefined), has_subclasses: Number(spell.subclasses !== undefined),
            };
            break;
        }
        case "scene":
            table = "scenes";
            fields = { description: entity.data.description ?? null, campaign_name: entity.data.campaignName ?? null };
            break;
        case "note":
            table = "notes";
            fields = { markdown: entity.data.markdown };
            break;
        case "track":
            table = "tracks";
            fields = { atmosphere: entity.data.atmosphere ?? null, loop: Number(entity.data.loop) };
            break;
        case "asset":
            table = "assets";
            fields = { file_name: entity.data.fileName, media_type: entity.data.mediaType, byte_length: entity.data.byteLength };
            break;
    }
    const columns = Object.keys(fields);
    const bindings = Object.values(fields);
    db.run(`
        INSERT INTO ${table} (pack_id, local_id, ${columns.join(", ")})
        VALUES (?, ?, ${bindings.map(value => typeof value === "string" ? "CAST(? AS TEXT)" : "?").join(", ")})
        ON CONFLICT (pack_id, local_id) DO UPDATE SET
            ${columns.map(column => `${column} = excluded.${column}`).join(", ")}
    `, [...key, ...bindings.map(sqlText)]);
}

export function writeEntity(db: Database, entity: PackEntity, revision: string): void {
    const key = splitId(entity.entityId);
    const { name, source } = entity;
    db.run(`
        INSERT INTO entities (pack_id, local_id, kind, revision, name_ru, name_en, search_name_ru, search_name_en,
                              source_id, source_pages, source_group_name, source_group_code, source_homebrew)
        VALUES (?, ?, ?, ?, CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT),
                ?, CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), ?)
        ON CONFLICT (pack_id, local_id) DO UPDATE SET
            kind = excluded.kind, revision = excluded.revision,
            name_ru = excluded.name_ru, name_en = excluded.name_en,
            search_name_ru = excluded.search_name_ru, search_name_en = excluded.search_name_en,
            source_id = excluded.source_id, source_pages = excluded.source_pages,
            source_group_name = excluded.source_group_name, source_group_code = excluded.source_group_code,
            source_homebrew = excluded.source_homebrew
    `, [
        ...key, entity.kind, revision, name.ru ?? null, name.en ?? null,
        name.ru === undefined ? null : normalizedName(name.ru),
        name.en === undefined ? null : normalizedName(name.en),
        sourceId(db, key[0], source), source?.pages ?? null, source?.group?.name ?? null,
        source?.group?.code ?? null, sqlFlag(source?.homebrew),
    ].map(sqlText));
    writeType(db, key, entity);
    db.run("DELETE FROM entity_refs WHERE from_pack_id = ? AND from_local_id = ?", key);
    const stmt = db.prepare(`
        INSERT INTO entity_refs (from_pack_id, from_local_id, role, field_path, ordinal,
                                 to_pack_id, to_local_id, label, icon, class)
        VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT))
    `);
    try {
        for (const ref of referencesOf(entity)) {
            const path = ref.position === undefined ? ref.field : `${ref.field}@${ref.position}`;
            stmt.run([...key, ref.role, path, ref.ordinal, ...splitId(ref.targetId),
                ref.label ?? null, ref.icon ?? null, ref.class ?? null].map(sqlText));
        }
    } finally {
        stmt.free();
    }
}
