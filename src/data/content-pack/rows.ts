import { readAdventure, readCharacter, readEncounter, readPlaylist, writeCampaign } from "./campaignRows";
import { readArtifact, writeArtifact } from "./artifactRows";
import { readRaceData, writeRaceData } from "./raceRows";
import type { Database, SqlValue } from "sql.js";
import { referencesOf } from "../../domain/content-pack/references";
import { entityIdSchema, type PackEntity } from "../../domain/content-pack/schemas";
import { readMonster, writeMonster } from "./monsterRows";
import { readBackground, writeBackground } from "./backgroundRows";
import { readClassData, writeClassData } from "./classRows";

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
    feat_requirements: string;
    feat_description: string;
    feat_homebrew: number | null;
    equipment_price: string | null;
    equipment_weight: number | null;
    equipment_description: string;
    equipment_homebrew: number | null;
    equipment_categories: string;
    weapon_type: string;
    weapon_type_order: number | null;
    weapon_damage_dice: string | null;
    weapon_damage_type: string;
    weapon_price: string;
    weapon_weight: number;
    weapon_description: string | null;
    weapon_special: string | null;
    weapon_homebrew: number | null;
    weapon_properties: string;
    weapon_mastery: string | null;
    armor_type: string;
    armor_type_order: number | null;
    armor_class: string;
    armor_price: string;
    armor_weight: number;
    armor_description: string;
    armor_disadvantage: number | null;
    armor_requirement: number | null;
    armor_duration: string;
    rule_order: number;
    rule_description: string | null;
    rule_group: string | null;
    rule_icon: string | null;
    condition_code: string | null;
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
    ordinal: number;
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

function toEntity(row: EntityRow, db: Database): PackEntity {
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
        case "magic-item": {
            const data = readArtifact(db, row.pack_id, row.local_id);
            if (!data) throw new Error(`Missing magic item row: ${shared.entityId}`);
            return { ...shared, kind: "magic-item", data };
        }
        case "race":
        case "subrace": {
            const data = readRaceData(db, [row.pack_id, row.local_id], row.kind);
            if (!data) throw new Error(`Missing race row: ${shared.entityId}`);
            return { ...shared, kind: row.kind, data } as PackEntity;
        }
        case "monster": {
            const data = readMonster(db, row.pack_id, row.local_id);
            if (!data) throw new Error(`Missing monster row: ${shared.entityId}`);
            return { ...shared, kind: row.kind, data };
        }
        case "background": {
            const data = readBackground(db, row.pack_id, row.local_id);
            if (!data) throw new Error(`Missing background row: ${shared.entityId}`);
            return { ...shared, kind: row.kind, data };
        }
        case "class": {
            const data = readClassData(db, [row.pack_id, row.local_id]);
            if (!data || "parentId" in data) throw new Error(`Missing class row: ${shared.entityId}`);
            return { ...shared, kind: row.kind, data };
        }
        case "subclass": {
            const data = readClassData(db, [row.pack_id, row.local_id]);
            if (!data || !("parentId" in data)) throw new Error(`Missing subclass row: ${shared.entityId}`);
            return { ...shared, kind: row.kind, data };
        }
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
        case "adventure":
            return { ...shared, kind: row.kind, data: present({
                ...readAdventure(db, [row.pack_id, row.local_id]),
                noteId: byRole("adventure.note")[0]?.entityId, playlistId: byRole("adventure.playlist")[0]?.entityId,
            }) };
        case "playlist":
            return { ...shared, kind: row.kind, data: readPlaylist(db, [row.pack_id, row.local_id]) };
        case "encounter":
            return { ...shared, kind: row.kind, data: readEncounter(db, [row.pack_id, row.local_id],
                (role, ordinal = 0) => byRole(role).find(ref => ref.ordinal === ordinal)?.entityId) };
        case "character-sheet":
            return { ...shared, kind: row.kind, data: readCharacter(db, [row.pack_id, row.local_id]) };
        case "scene":
            return { ...shared, kind: row.kind, data: present({
                description: row.scene_description ?? undefined,
                campaignName: row.campaign_name ?? undefined,
                noteId: byRole("scene.note")[0]?.entityId,
                trackId: byRole("scene.track")[0]?.entityId,
                encounterIds: byRole("scene.encounter").map(ref => ref.entityId),
            }) };
        case "feat":
            return { ...shared, kind: row.kind, data: present({
                requirements: row.feat_requirements, description: row.feat_description, homebrew: flag(row.feat_homebrew),
            }) };
        case "equipment":
            return { ...shared, kind: row.kind, data: present({
                price: row.equipment_price ?? undefined, weight: row.equipment_weight ?? undefined,
                description: row.equipment_description, categories: JSON.parse(row.equipment_categories) as string[],
                homebrew: flag(row.equipment_homebrew),
            }) };
        case "weapon": {
            const properties = JSON.parse(row.weapon_properties) as Array<{ name: string; description: string; distance: string | null; position: number }>;
            const propertyRefs = byRole("weapon.property");
            return { ...shared, kind: row.kind, data: present({
                type: present({ name: row.weapon_type, order: row.weapon_type_order ?? undefined }),
                damage: present({ dice: row.weapon_damage_dice ?? undefined, type: row.weapon_damage_type }),
                price: row.weapon_price, weight: row.weapon_weight, homebrew: flag(row.weapon_homebrew),
                special: row.weapon_special ?? undefined, description: row.weapon_description ?? undefined,
                mastery2024: row.weapon_mastery ?? undefined,
                properties: properties.map(property => present({ name: property.name, description: property.description,
                    distance: property.distance ?? undefined, entityId: propertyRefs.find(ref => ref.ordinal === property.position)?.entityId })),
            }) };
        }
        case "armor":
            return { ...shared, kind: row.kind, data: present({
                type: present({ name: row.armor_type, order: row.armor_type_order ?? undefined }),
                armorClass: row.armor_class, price: row.armor_price, weight: row.armor_weight,
                description: row.armor_description, disadvantage: flag(row.armor_disadvantage),
                requirement: row.armor_requirement ?? undefined, duration: row.armor_duration,
            }) };
        case "rule-group":
            return { ...shared, kind: row.kind, data: present({ order: row.rule_order,
                description: row.rule_description ?? undefined, group: row.rule_group ?? undefined,
                icon: row.rule_icon ?? undefined, parentId: byRole("rule.parent")[0]?.entityId }) };
        case "rule":
            return { ...shared, kind: row.kind, data: present({ order: row.rule_order,
                description: row.rule_description ?? undefined, group: row.rule_group ?? undefined,
                icon: row.rule_icon ?? undefined, groupId: (byRole("rule.group")[0] ?? byRole("rule.parent")[0])?.entityId }) };
        case "condition":
            return { ...shared, kind: row.kind, data: present({ order: row.rule_order,
                description: row.rule_description ?? undefined, group: row.rule_group ?? undefined,
                icon: row.rule_icon ?? undefined, code: row.condition_code ?? undefined,
                groupId: (byRole("rule.group")[0] ?? byRole("rule.parent")[0])?.entityId }) };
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

function readRows(db: Database, from: "entities" | "catalog_entities", where: string[], values: SqlValue[], page?: { offset: number; limit: number }): PackEntity[] {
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
               CAST(ft.prerequisite_text AS BLOB) AS feat_requirements, CAST(ft.description AS BLOB) AS feat_description,
               ft.homebrew AS feat_homebrew,
               CAST(eq.price_text AS BLOB) AS equipment_price, eq.weight_lb AS equipment_weight,
               CAST(eq.description AS BLOB) AS equipment_description, eq.homebrew AS equipment_homebrew,
               (SELECT json_group_array(category) FROM (
                   SELECT category FROM equipment_categories AS ec
                   WHERE ec.pack_id = e.pack_id AND ec.local_id = e.local_id ORDER BY ec.position
               )) AS equipment_categories,
               CAST(w.weapon_type AS BLOB) AS weapon_type, w.weapon_type_order, CAST(w.damage_dice AS BLOB) AS weapon_damage_dice,
               CAST(w.damage_type AS BLOB) AS weapon_damage_type, CAST(w.price_text AS BLOB) AS weapon_price,
               w.weight_lb AS weapon_weight, CAST(w.description AS BLOB) AS weapon_description,
               CAST(w.special AS BLOB) AS weapon_special, w.homebrew AS weapon_homebrew,
               CAST(wm.mastery_code AS BLOB) AS weapon_mastery,
               (SELECT json_group_array(json_object('name', name, 'description', description, 'distance', distance, 'position', position))
                  FROM (SELECT name, description, distance, position FROM weapon_properties wp
                        WHERE wp.pack_id = e.pack_id AND wp.local_id = e.local_id ORDER BY wp.position)) AS weapon_properties,
               CAST(ar.armor_type AS BLOB) AS armor_type, ar.armor_type_order, CAST(ar.ac_text AS BLOB) AS armor_class,
               CAST(ar.price_text AS BLOB) AS armor_price, ar.weight_lb AS armor_weight, CAST(ar.description AS BLOB) AS armor_description,
               ar.stealth_disadvantage AS armor_disadvantage, ar.strength_requirement AS armor_requirement,
               CAST(ar.donning_time AS BLOB) AS armor_duration,
               coalesce(rg.sort_order, r.sort_order, c.sort_order) AS rule_order,
               CAST(coalesce(rg.description, r.description, c.description) AS BLOB) AS rule_description,
               CAST(coalesce(rg.group_text, r.group_text, c.group_text) AS BLOB) AS rule_group,
               CAST(coalesce(rg.icon, r.icon, c.icon) AS BLOB) AS rule_icon, CAST(c.code AS BLOB) AS condition_code,
               CAST(sc.description AS BLOB) AS scene_description, CAST(sc.campaign_name AS BLOB) AS campaign_name,
               CAST(n.markdown AS BLOB) AS markdown, CAST(t.atmosphere AS BLOB) AS atmosphere, t.loop,
               CAST(a.file_name AS BLOB) AS file_name, a.media_type, a.byte_length,
               (
                   SELECT json_group_array(json_object(
                       'role', role, 'entityId', to_pack_id || ':' || to_local_id,
                       'label', label, 'icon', icon, 'class', class, 'ordinal', ordinal
                   ))
                   FROM (
                       SELECT role, to_pack_id, to_local_id, label, icon, class, ordinal
                       FROM entity_refs AS ref
                       WHERE ref.from_pack_id = e.pack_id AND ref.from_local_id = e.local_id
                         AND ref.role NOT IN ('markdown.link', 'markdown.embed')
                       ORDER BY ref.role, ref.ordinal
                   )
               ) AS references_json
        FROM ${from} AS e
        LEFT JOIN sources AS src ON src.pack_id = e.pack_id AND src.source_id = e.source_id
        LEFT JOIN spells AS sp USING (pack_id, local_id)
        LEFT JOIN feats AS ft USING (pack_id, local_id)
        LEFT JOIN equipment AS eq USING (pack_id, local_id)
        LEFT JOIN weapons AS w USING (pack_id, local_id)
        LEFT JOIN weapon_masteries_2024 AS wm USING (pack_id, local_id)
        LEFT JOIN armor AS ar USING (pack_id, local_id)
        LEFT JOIN magic_items AS mi USING (pack_id, local_id)
        LEFT JOIN monsters AS m USING (pack_id, local_id)
        LEFT JOIN rule_groups AS rg USING (pack_id, local_id)
        LEFT JOIN rules AS r USING (pack_id, local_id)
        LEFT JOIN conditions AS c USING (pack_id, local_id)
        LEFT JOIN scenes AS sc USING (pack_id, local_id)
        LEFT JOIN notes AS n USING (pack_id, local_id)
        LEFT JOIN tracks AS t USING (pack_id, local_id)
        LEFT JOIN assets AS a USING (pack_id, local_id)
        WHERE e.kind IN ('spell','feat','equipment','weapon','armor','magic-item','race','subrace','monster','background','class','subclass','rule-group','rule','condition','scene','note','track','asset','adventure','playlist','encounter','character-sheet')
          ${where.map(condition => `AND (${condition})`).join("\n")}
        ORDER BY ${page ? "sp.level, e.search_name_ru, e.search_name_en, e.pack_id, e.local_id" : "e.pack_id, e.local_id"}
        ${page ? "LIMIT ? OFFSET ?" : ""}
    `);
    try {
        stmt.bind([...values.map(sqlText), ...(page ? [page.limit, page.offset] : [])]);
        const entities: PackEntity[] = [];
        while (stmt.step()) {
            const row = stmt.getAsObject();
            for (const key of Object.keys(row)) {
                const value = row[key];
                if (value instanceof Uint8Array) row[key] = decoder.decode(value);
            }
            entities.push(toEntity(row as unknown as EntityRow, db));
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
    classIds?: readonly string[];
    parentClassId?: string;
    parentRaceId?: string;
    levels?: readonly number[];
    schools?: readonly string[];
    sources?: readonly string[];
    sourceLabels?: readonly string[];
    minWeight?: number;
    maxWeight?: number;
    homebrew?: boolean | null;
    categories?: readonly string[];
    weaponTypes?: readonly string[];
    artifactTypes?: readonly string[];
    artifactRarities?: readonly string[];
    damageTypes?: readonly string[];
    damageDice?: readonly string[];
    masteries?: readonly string[];
    armorTypes?: readonly string[];
    monsterTypes?: readonly string[];
    challengeRatings?: readonly string[];
    minChallenge?: number;
    maxChallenge?: number;
    damageImmunities?: readonly string[];
    diceTypes?: readonly string[];
    raceTypes?: readonly string[];
    raceAbilities?: readonly string[];
    stealthDisadvantage?: boolean | null;
    minStrength?: number;
    maxStrength?: number;
    page?: { offset: number; limit: number };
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
    if (filter.minChallenge !== undefined) add("m.challenge_rating >= ?", filter.minChallenge);
    if (filter.maxChallenge !== undefined) add("m.challenge_rating <= ?", filter.maxChallenge);
    if (filter.damageImmunities?.length) {
        add(`EXISTS (SELECT 1 FROM monster_ordered_values mv WHERE mv.pack_id=e.pack_id AND mv.local_id=e.local_id
            AND mv.category='damageImmunities' AND mv.name IN (${filter.damageImmunities.map(() => "CAST(? AS TEXT)").join(", ")}))`, ...filter.damageImmunities);
    }
    const weight = "CASE e.kind WHEN 'equipment' THEN eq.weight_lb WHEN 'weapon' THEN w.weight_lb WHEN 'armor' THEN ar.weight_lb END";
    if (filter.minWeight !== undefined) add(`${weight} >= ?`, filter.minWeight);
    if (filter.maxWeight !== undefined) add(`${weight} <= ?`, filter.maxWeight);
    if (filter.minStrength !== undefined) add("ar.strength_requirement >= ?", filter.minStrength);
    if (filter.maxStrength !== undefined) add("ar.strength_requirement <= ?", filter.maxStrength);
    if (filter.stealthDisadvantage !== undefined) {
        if (filter.stealthDisadvantage === null) add("ar.stealth_disadvantage IS NULL");
        else add("ar.stealth_disadvantage = ?", Number(filter.stealthDisadvantage));
    }
    if (filter.homebrew !== undefined) {
        const column = "CASE e.kind WHEN 'feat' THEN ft.homebrew WHEN 'equipment' THEN eq.homebrew WHEN 'weapon' THEN w.homebrew END";
        if (filter.homebrew === null) add(`${column} IS NULL`);
        else add(`${column} = ?`, Number(filter.homebrew));
    }
    if (filter.categories?.length) {
        add(`EXISTS (SELECT 1 FROM equipment_categories ec WHERE ec.pack_id = e.pack_id AND ec.local_id = e.local_id
            AND ec.category IN (${filter.categories.map(() => "CAST(? AS TEXT)").join(", ")}))`, ...filter.categories);
    }
    if (filter.source !== undefined) add("src.code = CAST(? AS TEXT) OR src.name = CAST(? AS TEXT)", filter.source, filter.source);
    if (filter.search) {
        const query = normalizedName(filter.search);
        add("instr(e.search_name_ru, CAST(? AS TEXT)) > 0 OR instr(e.search_name_en, CAST(? AS TEXT)) > 0", query, query);
    }
    if (filter.classId) {
        entityIdSchema.parse(filter.classId);
        add(`EXISTS (
            SELECT 1 FROM entity_refs AS ref
            WHERE ref.from_pack_id = e.pack_id AND ref.from_local_id = e.local_id
              AND ref.role = 'spell.class' AND ref.to_pack_id = ? AND ref.to_local_id = ?
        )`, ...splitId(filter.classId));
    }
    if (filter.classIds?.length) {
        const ids = filter.classIds.map(id => splitId(entityIdSchema.parse(id)));
        add(`EXISTS (
            SELECT 1 FROM entity_refs AS ref
            WHERE ref.from_pack_id = e.pack_id AND ref.from_local_id = e.local_id
              AND ref.role = 'spell.class'
              AND (${ids.map(() => "(ref.to_pack_id = ? AND ref.to_local_id = ?)").join(" OR ")})
        )`, ...ids.flat());
    }
    if (filter.parentClassId) {
        add(`EXISTS (SELECT 1 FROM entity_refs ref WHERE ref.from_pack_id=e.pack_id AND ref.from_local_id=e.local_id
            AND ref.role='subclass.class' AND ref.to_pack_id=? AND ref.to_local_id=?)`, ...splitId(entityIdSchema.parse(filter.parentClassId)));
    }
    if (filter.parentRaceId) {
        add(`EXISTS (SELECT 1 FROM entity_refs ref WHERE ref.from_pack_id=e.pack_id AND ref.from_local_id=e.local_id
            AND ref.role='subrace.race' AND ref.to_pack_id=? AND ref.to_local_id=?)`, ...splitId(entityIdSchema.parse(filter.parentRaceId)));
    }
    addSet("sp.level", filter.levels);
    addSet("sp.school", filter.schools);
    addSet("coalesce(src.code, src.name)", filter.sources);
    addSet("coalesce(src.code, src.name, '') || CASE WHEN coalesce(e.source_group_code, '') <> 'Basic' THEN '*' ELSE '' END", filter.sourceLabels);
    addSet("w.weapon_type", filter.weaponTypes);
    addSet("mi.item_type", filter.artifactTypes);
    addSet("mi.rarity_short", filter.artifactRarities);
    addSet("w.damage_type", filter.damageTypes);
    addSet("w.damage_dice", filter.damageDice);
    addSet("wm.mastery_code", filter.masteries);
    addSet("ar.armor_type", filter.armorTypes);
    addSet("m.creature_type", filter.monsterTypes);
    addSet("m.challenge_text", filter.challengeRatings);
    if (filter.raceTypes?.length) {
        const placeholders = filter.raceTypes.map(() => "CAST(? AS TEXT)").join(", ");
        add(`EXISTS (SELECT 1 FROM races r WHERE r.pack_id=e.pack_id AND r.local_id=e.local_id AND r.creature_type IN (${placeholders}))
            OR EXISTS (SELECT 1 FROM subraces sr WHERE sr.pack_id=e.pack_id AND sr.local_id=e.local_id AND sr.creature_type IN (${placeholders}))`, ...filter.raceTypes, ...filter.raceTypes);
    }
    if (filter.raceAbilities?.length) {
        add(`EXISTS (SELECT 1 FROM race_ordered_values rv WHERE rv.pack_id=e.pack_id AND rv.local_id=e.local_id AND rv.category='ability'
            AND rv.text1 IN (${filter.raceAbilities.map(() => "CAST(? AS TEXT)").join(", ")}))`, ...filter.raceAbilities);
    }
    if (filter.diceTypes?.length) {
        add(`EXISTS (SELECT 1 FROM classes cl WHERE cl.pack_id=e.pack_id AND cl.local_id=e.local_id AND cl.dice_text IN (${filter.diceTypes.map(() => "CAST(? AS TEXT)").join(", ")}))
            OR EXISTS (SELECT 1 FROM subclasses sc2 WHERE sc2.pack_id=e.pack_id AND sc2.local_id=e.local_id AND sc2.dice_text IN (${filter.diceTypes.map(() => "CAST(? AS TEXT)").join(", ")}))`, ...filter.diceTypes, ...filter.diceTypes);
    }
    if (filter.page && (!Number.isSafeInteger(filter.page.offset) || filter.page.offset < 0
        || !Number.isSafeInteger(filter.page.limit) || filter.page.limit < 1)) {
        throw new Error("Недопустимые параметры страницы каталога.");
    }
    return readRows(db, "catalog_entities", where, values, filter.page);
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
    let table: "spells" | "feats" | "equipment" | "weapons" | "armor" | "rule_groups" | "rules" | "conditions" | "scenes" | "notes" | "tracks" | "assets";
    let fields: Record<string, SqlValue>;
    switch (entity.kind) {
        case "magic-item": writeArtifact(db, key[0], key[1], entity.data); return;
        case "race":
        case "subrace": writeRaceData(db, key, entity.kind, entity.data); return;
        case "monster": writeMonster(db, key[0], key[1], entity.data); return;
        case "background": writeBackground(db, key[0], key[1], entity.data); return;
        case "class":
        case "subclass": writeClassData(db, key, entity.kind, entity.data); return;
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
        case "adventure":
        case "playlist":
        case "encounter":
        case "character-sheet":
            writeCampaign(db, key, entity);
            return;
        case "scene":
            table = "scenes";
            fields = { description: entity.data.description ?? null, campaign_name: entity.data.campaignName ?? null };
            break;
        case "feat":
            table = "feats";
            fields = { prerequisite_text: entity.data.requirements, description: entity.data.description,
                homebrew: sqlFlag(entity.data.homebrew) };
            break;
        case "equipment":
            table = "equipment";
            fields = { price_text: entity.data.price ?? null, weight_lb: entity.data.weight ?? null,
                description: entity.data.description, homebrew: sqlFlag(entity.data.homebrew) };
            break;
        case "weapon":
            table = "weapons";
            fields = { weapon_type: entity.data.type.name, weapon_type_order: entity.data.type.order ?? null,
                damage_dice: entity.data.damage.dice ?? null, damage_type: entity.data.damage.type,
                price_text: entity.data.price, weight_lb: entity.data.weight, homebrew: sqlFlag(entity.data.homebrew),
                special: entity.data.special ?? null, description: entity.data.description ?? null };
            break;
        case "armor":
            table = "armor";
            fields = { armor_type: entity.data.type.name, armor_type_order: entity.data.type.order ?? null,
                ac_text: entity.data.armorClass, price_text: entity.data.price, weight_lb: entity.data.weight,
                description: entity.data.description, stealth_disadvantage: sqlFlag(entity.data.disadvantage),
                strength_requirement: entity.data.requirement ?? null, donning_time: entity.data.duration };
            break;
        case "rule-group":
        case "rule":
        case "condition":
            table = entity.kind === "rule-group" ? "rule_groups" : entity.kind === "rule" ? "rules" : "conditions";
            fields = { sort_order: entity.data.order, description: entity.data.description ?? null,
                group_text: entity.data.group ?? null, icon: entity.data.icon ?? null,
                ...(entity.kind === "condition" ? { code: entity.data.code ?? null } : {}) };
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
    if (entity.kind === "equipment") {
        db.run("DELETE FROM equipment_categories WHERE pack_id = ? AND local_id = ?", key);
        const stmt = db.prepare("INSERT INTO equipment_categories (pack_id, local_id, position, category) VALUES (?, ?, ?, CAST(? AS TEXT))");
        try { entity.data.categories.forEach((category, index) => stmt.run([...key, index, sqlText(category)])); }
        finally { stmt.free(); }
    }
    if (entity.kind === "weapon") {
        db.run("DELETE FROM weapon_properties WHERE pack_id = ? AND local_id = ?", key);
        const stmt = db.prepare("INSERT INTO weapon_properties (pack_id, local_id, position, name, description, distance) VALUES (?, ?, ?, CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT))");
        try { entity.data.properties.forEach((property, index) => stmt.run([...key, index,
            sqlText(property.name), sqlText(property.description), sqlText(property.distance ?? null)])); }
        finally { stmt.free(); }
        db.run("DELETE FROM weapon_masteries_2024 WHERE pack_id = ? AND local_id = ?", key);
        if (entity.data.mastery2024 !== undefined) {
            db.run("INSERT INTO weapon_masteries_2024 (pack_id, local_id, mastery_code) VALUES (?, ?, CAST(? AS TEXT))",
                [...key, sqlText(entity.data.mastery2024)]);
        }
    }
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
            if (ref.role === "adventure.scene" || ref.role === "playlist.track" || ref.role === "encounter.condition"
                || ref.role === "adventure.edge-from" || ref.role === "adventure.edge-to") continue;
            const path = ref.position === undefined ? ref.field : `${ref.field}@${ref.position}`;
            stmt.run([...key, ref.role, path, ref.ordinal, ...splitId(ref.targetId),
                ref.label ?? null, ref.icon ?? null, ref.class ?? null].map(sqlText));
        }
    } finally {
        stmt.free();
    }
}
