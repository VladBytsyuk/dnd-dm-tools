import type { Database, SqlValue } from "sql.js";
import type { MonsterData } from "../../domain/content-pack/monsterSchema";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const bind = (value: SqlValue): SqlValue => typeof value === "string" && value.includes("\0") ? encoder.encode(value) : value;
const rows = (db: Database, sql: string, values: SqlValue[]) => (db.exec(sql, values.map(bind))[0]?.values ?? [])
    .map(row => row.map(value => value instanceof Uint8Array ? decoder.decode(value) : value));
const optional = <T>(value: T | null): T | undefined => value === null ? undefined : value;
const flags = {
    size: 1 << 0, hits: 1 << 1, speed: 1 << 2, ability: 1 << 3, savingThrows: 1 << 4,
    skills: 1 << 5, damageVulnerabilities: 1 << 6, damageResistances: 1 << 7, damageImmunities: 1 << 8,
    conditionImmunities: 1 << 9, senses: 1 << 10, senseValues: 1 << 11, languages: 1 << 12,
    feats: 1 << 13, actions: 1 << 14, bonusActions: 1 << 15, reactions: 1 << 16,
    legendary: 1 << 17, mythic: 1 << 18, lair: 1 << 19, tags: 1 << 20, environment: 1 << 21, armors: 1 << 22,
} as const;
type OptionalKey = Exclude<keyof typeof flags, "senseValues">;

function challenge(value: string): number | null {
    const match = /^\s*(\d+)(?:\s*\/\s*(\d+))?\s*$/u.exec(value);
    if (!match) return null;
    const denominator = match[2] === undefined ? 1 : Number(match[2]);
    const result = Number(match[1]) / denominator;
    return Number.isFinite(result) ? result : null;
}

/** The entity envelope exists; the caller owns the SQL transaction and reference rows. */
export function writeMonster(db: Database, packId: string, localId: string, data: MonsterData): void {
    let presence = 0;
    for (const key of Object.keys(flags) as Array<keyof typeof flags>) {
        if (key === "senseValues" ? data.senses?.senses !== undefined : data[key as OptionalKey] !== undefined) presence |= flags[key];
    }
    const type = typeof data.type === "string" ? data.type : data.type.name;
    const typeOrder = typeof data.type === "string" ? null : data.type.order ?? null;
    const fields: Record<string, SqlValue> = {
        creature_type: type, type_is_object: Number(typeof data.type !== "string"), type_order: typeOrder,
        challenge_rating: challenge(data.challengeRating), challenge_text: data.challengeRating,
        size_ru: data.size?.rus ?? null, size_en: data.size?.eng ?? null, size_cell: data.size?.cell ?? null,
        experience: data.experience ?? null, proficiency_text: data.proficiencyBonus ?? null, alignment: data.alignment ?? null,
        armor_class: data.armorClass ?? null, hit_points: data.hits?.average ?? null, hit_formula: data.hits?.formula ?? null,
        hit_sign: data.hits?.sign ?? null, hit_bonus: data.hits?.bonus ?? null, hit_text: data.hits?.text ?? null,
        passive_text: data.senses?.passivePerception ?? null,
        legendary_actions_count: data.legendary?.count ?? null, legendary_description: data.legendary?.description ?? null,
        mythic_actions_count: data.mythic?.count ?? null, mythic_description: data.mythic?.description ?? null,
        lair_description: data.lair?.description ?? null, lair_action: data.lair?.action ?? null, lair_effect: data.lair?.effect ?? null,
        description: data.description ?? null, presence_flags: presence,
    };
    const columns = Object.keys(fields), values = Object.values(fields);
    db.run(`INSERT INTO monsters (pack_id, local_id, ${columns.join(", ")}) VALUES (?, ?, ${values.map(value => typeof value === "string" ? "CAST(? AS TEXT)" : "?").join(", ")})
        ON CONFLICT (pack_id, local_id) DO UPDATE SET ${columns.map(column => `${column}=excluded.${column}`).join(", ")}`,
        [packId, localId, ...values.map(bind)]);
    db.run("DELETE FROM monster_abilities WHERE pack_id=? AND local_id=?", [packId, localId]);
    if (data.ability) for (const [ability, score] of Object.entries(data.ability)) {
        db.run("INSERT INTO monster_abilities (pack_id,local_id,ability,score) VALUES (?,?,?,?)", [packId, localId, ability, score]);
    }
    db.run("DELETE FROM monster_ordered_values WHERE pack_id=? AND local_id=?", [packId, localId]);
    const stmt = db.prepare(`INSERT INTO monster_ordered_values (pack_id,local_id,category,position,name,value_text,value_number,value_kind,auxiliary,extra)
        VALUES (?,?,?,?,CAST(? AS TEXT),CAST(? AS TEXT),?,CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT))`);
    const add = (category: string, position: number, name: string | null, value?: string | number,
        auxiliary?: string, extra?: string) => stmt.run([packId, localId, category, position, bind(name),
            bind(typeof value === "string" ? value : null), typeof value === "number" ? value : null,
            value === undefined ? null : typeof value === "number" ? "number" : "text", bind(auxiliary ?? null), bind(extra ?? null)]);
    try {
        data.speed?.forEach((value, i) => add("speed", i, value.name ?? null, value.value, value.additional));
        data.savingThrows?.forEach((value, i) => add("savingThrows", i, value.name, value.value, value.shortName));
        for (const key of ["skills", "feats", "actions", "bonusActions", "reactions"] as const) {
            data[key]?.forEach((value, i) => add(key, i, value.name, value.value));
        }
        for (const key of ["damageVulnerabilities", "damageResistances", "damageImmunities", "conditionImmunities", "languages", "environment"] as const) {
            data[key]?.forEach((value, i) => add(key, i, value));
        }
        data.senses?.senses?.forEach((value, i) => add("senses", i, value.name, value.value));
        data.tags?.forEach((value, i) => add("tags", i, value.name, value.description));
        data.armors?.forEach((value, i) => add("armors", i, value.name, undefined, value.type));
        data.legendary?.list.forEach((value, i) => add("legendary", i, value.name, value.value));
        data.mythic?.list.forEach((value, i) => add("mythic", i, value.name, value.value));
    } finally { stmt.free(); }
}

type OrderedRow = { position: number; name: string | null; value: string | number | undefined; auxiliary: string | undefined; extra: string | undefined };

/** Reconstructs payload fields and full IDs from normalized rows, preserving order and empty values. */
export function readMonster(db: Database, packId: string, localId: string): MonsterData | undefined {
    const key = [packId, localId];
    const row = rows(db, `SELECT CAST(creature_type AS BLOB),type_is_object,type_order,CAST(challenge_text AS BLOB),
        CAST(size_ru AS BLOB),CAST(size_en AS BLOB),CAST(size_cell AS BLOB),experience,CAST(proficiency_text AS BLOB),
        CAST(alignment AS BLOB),armor_class,hit_points,CAST(hit_formula AS BLOB),CAST(hit_sign AS BLOB),hit_bonus,
        CAST(hit_text AS BLOB),CAST(passive_text AS BLOB),legendary_actions_count,CAST(legendary_description AS BLOB),
        mythic_actions_count,CAST(mythic_description AS BLOB),CAST(lair_description AS BLOB),CAST(lair_action AS BLOB),
        CAST(lair_effect AS BLOB),CAST(description AS BLOB),presence_flags FROM monsters WHERE pack_id=? AND local_id=?`, key)[0];
    if (!row) return;
    const text = (index: number) => optional(row[index] as string | null);
    const number = (index: number) => optional(row[index] as number | null);
    const presence = Number(row[25]);
    const has = (key: keyof typeof flags) => (presence & flags[key]) !== 0;
    const byCategory = new Map<string, OrderedRow[]>();
    for (const item of rows(db, `SELECT category,position,CAST(name AS BLOB),CAST(value_text AS BLOB),value_number,value_kind,
        CAST(auxiliary AS BLOB),CAST(extra AS BLOB) FROM monster_ordered_values WHERE pack_id=? AND local_id=? ORDER BY category,position`, key)) {
        const category = String(item[0]);
        const value: OrderedRow = { position: Number(item[1]), name: item[2] as string | null,
            value: item[5] === "number" ? Number(item[4]) : item[5] === "text" ? String(item[3]) : undefined,
            auxiliary: optional(item[6] as string | null), extra: optional(item[7] as string | null) };
        const group = byCategory.get(category); if (group) group.push(value); else byCategory.set(category, [value]);
    }
    const list = (category: string) => byCategory.get(category) ?? [];
    const named = (category: string) => list(category).map(item => ({ name: item.name!, value: item.value! }));
    const strings = (category: string) => list(category).map(item => item.name!);
    const refs = rows(db, `SELECT role,ordinal,to_pack_id || ':' || to_local_id FROM entity_refs
        WHERE from_pack_id=? AND from_local_id=? AND role LIKE 'monster.%' ORDER BY role,ordinal`, key);
    const ref = (role: string, position: number) => refs.find(value => value[0] === role && value[1] === position)?.[2] as string | undefined;
    const actions = (category: "actions" | "bonusActions" | "reactions") => list(category).map(item => ({
        name: item.name!, value: item.value!, ...(ref(`monster.${category}.entity`, item.position) === undefined ? {} : { entityId: ref(`monster.${category}.entity`, item.position)! }),
        ...(ref(`monster.${category}.weapon`, item.position) === undefined ? {} : { weaponId: ref(`monster.${category}.weapon`, item.position)! }),
    }));
    const abilities = Object.fromEntries(rows(db, "SELECT ability,score FROM monster_abilities WHERE pack_id=? AND local_id=?", key)) as MonsterData["ability"];
    return {
        type: row[1] ? { name: String(row[0]), ...(row[2] === null ? {} : { order: Number(row[2]) }) } : String(row[0]),
        challengeRating: String(row[3]),
        ...(has("size") ? { size: { rus: String(row[4]), eng: String(row[5]), cell: String(row[6]) } } : {}),
        ...(row[7] === null ? {} : { experience: number(7)! }), ...(row[8] === null ? {} : { proficiencyBonus: text(8)! }),
        ...(row[9] === null ? {} : { alignment: text(9)! }), ...(row[10] === null ? {} : { armorClass: number(10)! }),
        ...(has("armors") ? { armors: list("armors").map(item => ({ name: item.name!, type: item.auxiliary!, entityId: ref("monster.armor", item.position) ?? null })) } : {}),
        ...(has("hits") ? { hits: { average: number(11)!, ...(row[12] === null ? {} : { formula: text(12)! }),
            ...(row[13] === null ? {} : { sign: text(13)! }), ...(row[14] === null ? {} : { bonus: number(14)! }), ...(row[15] === null ? {} : { text: text(15)! }) } } : {}),
        ...(has("speed") ? { speed: list("speed").map(item => ({ ...(item.name === null ? {} : { name: item.name }),
            ...(item.value === undefined ? {} : { value: item.value as number }), ...(item.auxiliary === undefined ? {} : { additional: item.auxiliary }) })) } : {}),
        ...(has("ability") ? { ability: abilities! } : {}),
        ...(has("savingThrows") ? { savingThrows: list("savingThrows").map(item => ({ name: item.name!, shortName: item.auxiliary!, value: item.value as number })) } : {}),
        ...(has("skills") ? { skills: named("skills") } : {}),
        ...(has("damageVulnerabilities") ? { damageVulnerabilities: strings("damageVulnerabilities") } : {}),
        ...(has("damageResistances") ? { damageResistances: strings("damageResistances") } : {}),
        ...(has("damageImmunities") ? { damageImmunities: strings("damageImmunities") } : {}),
        ...(has("conditionImmunities") ? { conditionImmunities: strings("conditionImmunities") } : {}),
        ...(has("senses") ? { senses: { passivePerception: String(row[16]), ...(has("senseValues") ? { senses: list("senses").map(item => ({ name: item.name!, value: item.value as number })) } : {}) } } : {}),
        ...(has("languages") ? { languages: strings("languages") } : {}), ...(has("feats") ? { feats: named("feats") } : {}),
        ...(has("actions") ? { actions: actions("actions") } : {}), ...(has("bonusActions") ? { bonusActions: actions("bonusActions") } : {}),
        ...(has("reactions") ? { reactions: actions("reactions") } : {}),
        ...(has("legendary") ? { legendary: { count: number(17)!, description: text(18)!, list: named("legendary") } } : {}),
        ...(has("mythic") ? { mythic: { count: number(19)!, description: text(20)!, list: named("mythic") } } : {}),
        ...(has("lair") ? { lair: { description: text(21)!, action: text(22)!, effect: text(23)! } } : {}),
        ...(row[24] === null ? {} : { description: text(24)! }),
        ...(has("tags") ? { tags: list("tags").map(item => ({ name: item.name!, description: item.value as string })) } : {}),
        ...(has("environment") ? { environment: strings("environment") } : {}),
        images: refs.filter(value => value[0] === "monster.image").map(value => String(value[2])),
    };
}
