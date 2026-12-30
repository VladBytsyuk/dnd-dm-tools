import type { Database, SqlValue } from "sql.js";
import type { PackEntity } from "../../domain/content-pack/schemas";
import { characterSheetDataSchema } from "../../domain/content-pack/campaignSchema";

type Key = [string, string];
type Adventure = Extract<PackEntity, { kind: "adventure" }>["data"];
type Playlist = Extract<PackEntity, { kind: "playlist" }>["data"];
type Encounter = Extract<PackEntity, { kind: "encounter" }>["data"];
type Character = Extract<PackEntity, { kind: "character-sheet" }>["data"];
type CampaignEntity = Extract<PackEntity, { kind: "adventure" | "playlist" | "encounter" | "character-sheet" }>;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const optional = <T>(value: T | null) => value ?? undefined;
const idParts = (id: string) => id.split(":");

function query(db: Database, sql: string, values: SqlValue[]): SqlValue[][] {
    return (db.exec(sql, values)[0]?.values ?? []).map(row =>
        row.map(value => value instanceof Uint8Array ? decoder.decode(value) : value));
}

function insert(db: Database, table: string, columns: string, values: SqlValue[]): void {
    db.run(`INSERT INTO ${table} (pack_id, local_id, ${columns})
        VALUES (?, ?, ${values.slice(2).map(value => typeof value === "string" ? "CAST(? AS TEXT)" : "?").join(", ")})`,
    values.map(value => typeof value === "string" && value.includes("\0") ? encoder.encode(value) : value));
}

export function readAdventure(db: Database, key: Key): Omit<Adventure, "noteId" | "playlistId"> {
    const [description, campaignName] = query(db, "SELECT CAST(description AS BLOB), CAST(campaign_name AS BLOB) FROM adventures WHERE pack_id = ? AND local_id = ?", key)[0] as [string | null, string | null];
    const scenes = query(db, `SELECT scene_pack_id || ':' || scene_local_id, x, y FROM adventure_scenes
        WHERE pack_id = ? AND local_id = ? ORDER BY position`, key).map(([sceneId, x, y]) =>
        ({ sceneId: String(sceneId), x: Number(x), y: Number(y) }));
    const links = query(db, `SELECT edge_id, from_pack_id || ':' || from_local_id, to_pack_id || ':' || to_local_id, from_side, to_side
        FROM adventure_edges WHERE pack_id = ? AND local_id = ? ORDER BY position`, key)
        .map(row => {
            const [edgeId, fromSceneId, toSceneId, fromSide, toSide] = row as [string, string, string,
                Adventure["links"][number]["fromSide"] | null, Adventure["links"][number]["toSide"] | null];
            return { edgeId, fromSceneId, toSceneId, ...(fromSide && { fromSide }), ...(toSide && { toSide }) };
        });
    return { description: optional(description), campaignName: optional(campaignName), scenes, links };
}

export function readPlaylist(db: Database, key: Key): Playlist {
    const [atmosphere] = query(db, "SELECT CAST(atmosphere AS BLOB) FROM playlists WHERE pack_id = ? AND local_id = ?", key)[0] as [string | null];
    return { ...(atmosphere !== null && { atmosphere }), items: query(db, `SELECT item_id, track_pack_id || ':' || track_local_id
        FROM playlist_items WHERE pack_id = ? AND local_id = ? ORDER BY position`, key)
        .map(([itemId, trackId]) => ({ itemId: String(itemId), trackId: String(trackId) })) };
}

export function readEncounter(db: Database, key: Key, link: (role: string, ordinal?: number) => string | undefined): Encounter {
    const [round, activeParticipantId] = query(db, "SELECT round, active_participant_id FROM encounters WHERE pack_id = ? AND local_id = ?", key)[0] as [number | null, string | null];
    const participants = query(db, `SELECT participant_id, CAST(name AS BLOB), side, initiative, initiative_modifier,
        armor_class, passive_perception, hp_current, hp_temporary, hp_max, is_dead, concentrating, color_hex, has_spell_slots, has_resources
        FROM encounter_participants WHERE pack_id = ? AND local_id = ? ORDER BY position`, key).map((row, i) => {
        const [participantId, name, side, initiative, initiativeModifier, armorClass, passivePerception,
            hpCurrent, hpTemporary, hpMax, isDead, concentrating, colorHex, hasSpellSlots, hasResources] = row as
            [string, string, Encounter["participants"][number]["side"], number, number, number, number, number,
                number, number, number, number | null, string | null, number, number];
        const childKey = [...key, participantId];
        const conditions = query(db, `SELECT condition_pack_id || ':' || condition_local_id, expires_on_round
            FROM encounter_participant_conditions WHERE pack_id = ? AND local_id = ? AND participant_id = ? ORDER BY position`, childKey)
            .map(([conditionId, expiresOnRound]) => ({ conditionId: String(conditionId), expiresOnRound: expiresOnRound as number | null }));
        const values = query(db, `SELECT category, value_id, CAST(label AS BLOB), current_value, maximum
            FROM encounter_participant_values WHERE pack_id = ? AND local_id = ? AND participant_id = ? ORDER BY position`, childKey);
        const monsterId = link("encounter.monster", i);
        const characterSheetId = link("encounter.character-sheet", i);
        const imageId = link("encounter.image", i);
        return {
            participantId, name, side, initiative, initiativeModifier, armorClass, passivePerception,
            hpCurrent, hpTemporary, hpMax, isDead: Boolean(isDead), conditions,
            ...(concentrating !== null && { isConcentrating: Boolean(concentrating) }),
            ...(colorHex !== null && { colorHex }), ...(monsterId && { monsterId }),
            ...(characterSheetId && { characterSheetId }), ...(imageId && { imageId }),
            ...(hasSpellSlots ? { spellSlots: values.filter(row => row[0] === "slot").map(([, level, , used, total]) =>
                ({ level: Number(level), total: Number(total), used: Number(used) })) } : {}),
            ...(hasResources ? { resources: values.filter(row => row[0] === "resource").map(([, resourceId, name, used, total]) =>
                ({ resourceId: String(resourceId), name: String(name), total: Number(total), used: Number(used) })) } : {}),
        };
    });
    const noteId = link("encounter.note");
    return { participants, ...(round !== null && { round }), ...(activeParticipantId !== null && { activeParticipantId }), ...(noteId && { noteId }) };
}

export function readCharacter(db: Database, key: Key): Character {
    const [externalLssId] = query(db, "SELECT external_lss_id FROM character_sheets WHERE pack_id = ? AND local_id = ?", key)[0];
    const tags = query(db, "SELECT CAST(tag AS BLOB) FROM character_tags WHERE pack_id = ? AND local_id = ? ORDER BY position", key)
        .map(([tag]) => String(tag));
    const nodes = query(db, `SELECT node_id, parent_node_id, CAST(property AS BLOB), value_type, CAST(text_value AS BLOB), number_value
        FROM character_snapshot_nodes WHERE pack_id = ? AND local_id = ? ORDER BY node_id`, key);
    type Container = Record<string, unknown> | unknown[];
    const parents = new Map<number, Container>();
    const snapshot: Record<string, unknown> = Object.create(null);
    for (const [id, parentId, property, type, text, number] of nodes) {
        const parent = parentId === null ? snapshot : parents.get(Number(parentId))!;
        let value: unknown;
        if (type === "array" || type === "object") {
            const child: Container = type === "array" ? [] : Object.create(null);
            parents.set(Number(id), child);
            value = child;
        } else if (type === "string") value = text;
        else if (type === "number") value = number;
        else if (type === "boolean") value = Boolean(number);
        else value = null;
        if (Array.isArray(parent)) parent.push(value);
        else parent[String(property)] = value;
    }
    return characterSheetDataSchema.parse({ ...snapshot, tags, ...(externalLssId !== null && { externalLssId }) });
}

export function writeCampaign(db: Database, key: Key, entity: CampaignEntity): void {
    const table = { adventure: "adventures", playlist: "playlists", encounter: "encounters", "character-sheet": "character_sheets" }[entity.kind];
    db.run(`DELETE FROM ${table} WHERE pack_id = ? AND local_id = ?`, key);
    if (entity.kind === "adventure") {
        const d = entity.data;
        insert(db, table, "description, campaign_name", [...key, d.description ?? null, d.campaignName ?? null]);
        d.scenes.forEach((s, i) => insert(db, "adventure_scenes", "scene_pack_id, scene_local_id, position, x, y",
            [...key, ...idParts(s.sceneId), i, s.x, s.y]));
        d.links.forEach((l, i) => insert(db, "adventure_edges", "edge_id, position, from_pack_id, from_local_id, to_pack_id, to_local_id, from_side, to_side",
            [...key, l.edgeId, i, ...idParts(l.fromSceneId), ...idParts(l.toSceneId), l.fromSide ?? null, l.toSide ?? null]));
    } else if (entity.kind === "playlist") {
        const d = entity.data;
        insert(db, table, "atmosphere", [...key, d.atmosphere ?? null]);
        d.items.forEach((item, i) => insert(db, "playlist_items", "item_id, position, track_pack_id, track_local_id",
            [...key, item.itemId, i, ...idParts(item.trackId)]));
    } else if (entity.kind === "encounter") {
        const d = entity.data;
        insert(db, table, "round, active_participant_id", [...key, d.round ?? null, d.activeParticipantId ?? null]);
        d.participants.forEach((p, i) => {
            const owner = [...key, p.participantId];
            insert(db, "encounter_participants", `participant_id, position, name, side, initiative, initiative_modifier, armor_class,
                passive_perception, hp_current, hp_temporary, hp_max, is_dead, concentrating, color_hex, has_spell_slots, has_resources`,
            [...owner, i, p.name, p.side, p.initiative, p.initiativeModifier, p.armorClass, p.passivePerception,
                p.hpCurrent, p.hpTemporary, p.hpMax, Number(p.isDead), p.isConcentrating === undefined ? null : Number(p.isConcentrating),
                p.colorHex ?? null, Number(p.spellSlots !== undefined), Number(p.resources !== undefined)]);
            p.conditions.forEach((c, j) => insert(db, "encounter_participant_conditions", "participant_id, position, condition_pack_id, condition_local_id, expires_on_round",
                [...owner, j, ...idParts(c.conditionId), c.expiresOnRound]));
            p.spellSlots?.forEach((s, j) => insert(db, "encounter_participant_values", "participant_id, position, category, value_id, current_value, maximum",
                [...owner, j, "slot", String(s.level), s.used, s.total]));
            p.resources?.forEach((r, j) => insert(db, "encounter_participant_values", "participant_id, position, category, value_id, label, current_value, maximum",
                [...owner, j, "resource", r.resourceId, r.name, r.used, r.total]));
        });
    } else {
        const { tags, ...snapshot } = entity.data;
        delete snapshot.externalLssId;
        writeCharacterColumns(db, key, entity.data);
        tags.forEach((tag, i) => insert(db, "character_tags", "tag, position", [...key, tag, i]));
        let nextId = 0;
        const walk = (value: unknown, parentId: number | null, property: string | null, i: number): void => {
            if (value === undefined) return;
            const id = nextId++;
            const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
            insert(db, "character_snapshot_nodes", "node_id, parent_node_id, property, position, value_type, text_value, number_value",
                [...key, id, parentId, property, i, type, typeof value === "string" ? value : null,
                    typeof value === "number" || typeof value === "boolean" ? Number(value) : null]);
            if (Array.isArray(value)) value.forEach((child, j) => walk(child, id, null, j));
            else if (value && typeof value === "object") Object.entries(value).forEach(([name, child], j) => walk(child, id, name, j));
        };
        Object.entries(snapshot).forEach(([name, value], i) => walk(value, null, name, i));
    }
}

function writeCharacterColumns(db: Database, key: Key, sheet: Character): void {
    const data = sheet.character;
    const experience = data?.info.experience.value.trim();
    const xp = experience && /^[+-]?\d+$/.test(experience) ? Number(experience) : NaN;
    const v = data?.vitality;
    insert(db, "character_sheets", `external_lss_id, level, player_name, experience, armor_class, proficiency_bonus,
        hit_points, hit_points_max, temporary_hit_points, initiative, passive_perception, background_text, race_text`,
    [...key, sheet.externalLssId ?? null, data?.info.level.value ?? null, data?.info.playerName.value ?? null,
        Number.isSafeInteger(xp) ? xp : null, v?.ac.value ?? null, v?.["proficiency-bonus"].value ?? null,
        v?.["hp-current"].value ?? null, v?.["hp-max"].value ?? null, v?.["hp-temp"].value ?? null,
        v?.initiative.value ?? null, v?.["passive-perception"].value ?? null, data?.info.background.value ?? null,
        data?.info.race.value ?? null]);
    if (!data) return;
    data.info.classes?.value.forEach((entry, position) => insert(db, "character_classes",
        "position, name, level, subclass_name, class_entity_id, subclass_entity_id",
        [...key, position, entry.className, entry.level, entry.subclassName ?? null, entry.classId ?? null, entry.subclassId ?? null]));
    for (const [ability, stat] of Object.entries(data.stats)) {
        insert(db, "character_stats", "category, stat, display_name, score, modifier",
            [...key, "ability", ability, stat.name, stat.score, stat.modifier]);
    }
    for (const [ability, save] of Object.entries(data.saves)) {
        insert(db, "character_stats", "category, stat, display_name, proficiency",
            [...key, "save", ability, save.name, Number(save.isProf)]);
    }
    for (const [keyName, skill] of Object.entries(data.skills)) {
        insert(db, "character_stats", "category, stat, display_name, base_ability, proficiency",
            [...key, "skill", keyName, skill.name, skill.baseStat, skill.isProf ?? null]);
    }
    for (const [section, field] of Object.entries(data.text)) {
        insert(db, "character_text_sections", "section, markdown, editor_id, is_hidden",
            [...key, section, editorText(field.value.data), field.value.id, field.isHidden === undefined ? null : Number(field.isHidden)]);
    }
    for (const [die, pool] of Object.entries(data.vitality["hp-dice-multi"].value)) {
        insert(db, "character_resources", "category, resource_id, value, maximum", [...key, "hit-die", die, pool.current, pool.total]);
    }
    for (const [level, slots] of Object.entries(data.spells.levels)) {
        insert(db, "character_resources", "category, resource_id, value, maximum",
            [...key, "spell-slot", level, slots.slotsUsed.filter(Boolean).length, slots.slotCountOverride]);
    }
    if (data.spells.pact) {
        const { slotLevel, slotsUsed, slotCountOverride } = data.spells.pact;
        insert(db, "character_resources", "category, resource_id, value, maximum",
            [...key, "pact-slot", String(slotLevel), slotsUsed.filter(Boolean).length, slotCountOverride]);
    }
}

function editorText(node: NonNullable<Character["character"]>["text"]["background"]["value"]["data"]): string {
    return node.text ?? (node.content ?? []).map(editorText).join(node.type === "doc" ? "\n\n" : "");
}
