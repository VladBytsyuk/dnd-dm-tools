import { fromMarkdown } from "mdast-util-from-markdown";
import { entityIdSchema } from "./schemas";
import type { PackEntity, PackManifest } from "./schemas";

type MarkdownNode = ReturnType<typeof fromMarkdown>["children"][number];
type TargetKind = PackEntity["kind"];

export interface ReferenceTarget {
    ruleset: PackManifest["ruleset"];
    kind: string;
    mediaType?: string;
    availability?: "disabled-target" | "deleted-target";
}

export type ResolveExternalEntity = (entityId: string) => ReferenceTarget | undefined;
type ReferenceIssue = "missing-target" | "wrong-ruleset" | "wrong-kind" | "wrong-media-type" | "disabled-target" | "deleted-target";

export interface ReferenceDiagnostic {
    code: ReferenceIssue;
    sourceId: string;
    targetId: string;
    field: string;
}

export interface Reference {
    targetId: string;
    field: string;
    role: string;
    ordinal: number;
    position?: string;
    label?: string;
    icon?: string;
    class?: string;
    kinds?: readonly TargetKind[];
    audio?: boolean;
    image?: boolean;
}

function markdownReferences(value: string | undefined, field: string): Reference[] {
    if (!value || (!value.includes("[") && !value.includes("<"))) {
        return [];
    }

    const definitions = new Map<string, string>();
    const links: { destination: string; indirect?: boolean; embed?: boolean; position?: string }[] = [];
    const pending: MarkdownNode[] = [...fromMarkdown(value).children].reverse();
    while (pending.length) {
        const node = pending.pop()!;
        const start = node.position?.start;
        const position = start && `${start.line}:${start.column}`;
        switch (node.type) {
            case "definition":
                if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
                break;
            case "link":
            case "image":
                links.push({ destination: node.url, embed: node.type === "image", position });
                break;
            case "linkReference":
            case "imageReference":
                links.push({
                    destination: node.identifier,
                    indirect: true,
                    embed: node.type === "imageReference",
                    position,
                });
                break;
        }
        if ("children" in node) {
            for (let index = node.children.length - 1; index >= 0; index--) {
                pending.push(node.children[index]);
            }
        }
    }

    const references: Reference[] = [];
    for (const { destination, indirect, embed, position } of links) {
        const url = indirect ? definitions.get(destination) : destination;
        if (url?.startsWith("dnd:")) {
            references.push({
                targetId: url.slice(4).split("#", 1)[0],
                field,
                role: embed ? "markdown.embed" : "markdown.link",
                ordinal: references.length,
                position: position ?? String(references.length),
                kinds: embed ? ["note", "asset"] : undefined,
            });
        }
    }
    return references;
}

function typed(targetId: string | undefined, role: string, field: string, kinds: readonly TargetKind[],
    ordinal = 0, image = false): Reference[] {
    return targetId === undefined ? [] : [{ targetId, role, field, kinds, ordinal, image }];
}

export function referencesOf(entity: PackEntity): Reference[] {
    switch (entity.kind) {
        case "spell":
            return [
                ...(entity.data.classes ?? []).map(({ entityId, ...display }, index) =>
                    ({ ...display, targetId: entityId, role: "spell.class", ordinal: index,
                        field: `data.classes.${index}.entityId`, kinds: ["class"] as const })),
                ...(entity.data.subclasses ?? []).map(({ entityId, ...display }, index) =>
                    ({ ...display, targetId: entityId, role: "spell.subclass", ordinal: index,
                        field: `data.subclasses.${index}.entityId`, kinds: ["subclass"] as const })),
                ...markdownReferences(entity.data.description, "data.description"),
                ...markdownReferences(entity.data.upper, "data.upper"),
            ];
        case "scene": {
            const { noteId, trackId, encounterIds, description } = entity.data;
            const refs: Reference[] = encounterIds.map((targetId, index) =>
                ({ targetId, role: "scene.encounter", ordinal: index, field: `data.encounterIds.${index}`, kinds: ["encounter"] }));
            if (noteId) refs.push({ targetId: noteId, role: "scene.note", ordinal: 0, field: "data.noteId", kinds: ["note"] });
            if (trackId) refs.push({ targetId: trackId, role: "scene.track", ordinal: 0, field: "data.trackId", kinds: ["track"] });
            return refs.concat(markdownReferences(description, "data.description"));
        }
        case "adventure": {
            const d = entity.data;
            return [
                ...typed(d.noteId, "adventure.note", "data.noteId", ["note"]),
                ...typed(d.playlistId, "adventure.playlist", "data.playlistId", ["playlist"]),
                ...d.scenes.flatMap((scene, i) => typed(scene.sceneId, "adventure.scene", `data.scenes.${i}.sceneId`, ["scene"], i)),
                ...d.links.flatMap((edge, i) => [
                    ...typed(edge.fromSceneId, "adventure.edge-from", `data.links.${i}.fromSceneId`, ["scene"], i),
                    ...typed(edge.toSceneId, "adventure.edge-to", `data.links.${i}.toSceneId`, ["scene"], i),
                ]),
                ...markdownReferences(d.description, "data.description"),
            ];
        }
        case "playlist":
            return entity.data.items.flatMap((item, i) => typed(item.trackId, "playlist.track", `data.items.${i}.trackId`, ["track"], i));
        case "encounter":
            return [
                ...typed(entity.data.noteId, "encounter.note", "data.noteId", ["note"]),
                ...entity.data.participants.flatMap((p, i) => {
                    const path = `data.participants.${i}`;
                    return [
                        ...typed(p.monsterId, "encounter.monster", `${path}.monsterId`, ["monster"], i),
                        ...typed(p.characterSheetId, "encounter.character-sheet", `${path}.characterSheetId`, ["character-sheet"], i),
                        ...typed(p.imageId, "encounter.image", `${path}.imageId`, ["asset"], i, true),
                        ...p.conditions.flatMap((c, j) => typed(c.conditionId, "encounter.condition", `${path}.conditions.${j}.conditionId`, ["condition"], j)),
                    ];
                }),
            ];
        case "character-sheet": {
            const d = entity.data;
            const equipment = ["weapon", "armor", "equipment", "magic-item"] as const;
            const lists = {
                classIds: ["class"], subclassIds: ["subclass"], spellIds: ["spell"],
                equipmentIds: equipment, conditionIds: ["condition"],
            } as const;
            return [
                ...typed(d.portraitId, "character.portrait", "data.portraitId", ["asset"], 0, true),
                ...typed(d.raceId, "character.race", "data.raceId", ["race"]),
                ...typed(d.subraceId, "character.subrace", "data.subraceId", ["subrace"]),
                ...typed(d.backgroundId, "character.background", "data.backgroundId", ["background"]),
                ...Object.entries(lists).flatMap(([field, kinds]) =>
                    (d[field as keyof typeof lists] ?? []).flatMap((id, i) => typed(id, `character.${field}`, `data.${field}.${i}`, kinds, i))),
                ...(d.character?.info.classes?.value ?? []).flatMap((entry, i) => [
                    ...typed(entry.classId, "character.class", `data.character.info.classes.value.${i}.classId`, ["class"], i),
                    ...typed(entry.subclassId, "character.subclass", `data.character.info.classes.value.${i}.subclassId`, ["subclass"], i),
                ]),
                ...(d.character?.equipmentList ?? []).flatMap((entry, i) => [
                    ...typed(entry.equipmentId, "character.equipment", `data.character.equipmentList.${i}.equipmentId`, equipment, i),
                    ...markdownReferences(entry.notes.value, `data.character.equipmentList.${i}.notes.value`),
                ]),
                ...(d.character?.weaponsList ?? []).flatMap((entry, i) => [
                    ...typed(entry.weaponId, "character.weapon", `data.character.weaponsList.${i}.weaponId`, ["weapon"], i),
                    ...markdownReferences(entry.notes.value, `data.character.weaponsList.${i}.notes.value`),
                ]),
                ...Object.entries(d.character?.spells.levels ?? {}).flatMap(([level, row]) => row.spells.flatMap((entry, i) =>
                    typed(entry.spellId, "character.spell", `data.character.spells.levels.${level}.spells.${i}.spellId`, ["spell"], i))),
            ];
        }
        case "track": {
            const { normalAudioId, combatAudioId } = entity.data;
            const refs: Reference[] = [];
            if (normalAudioId) refs.push({ targetId: normalAudioId, role: "track.normal-audio", ordinal: 0,
                field: "data.normalAudioId", kinds: ["asset"], audio: true });
            if (combatAudioId) refs.push({ targetId: combatAudioId, role: "track.combat-audio", ordinal: 0,
                field: "data.combatAudioId", kinds: ["asset"], audio: true });
            return refs;
        }
        case "note":
            return markdownReferences(entity.data.markdown, "data.markdown");
        case "feat":
            return [
                ...markdownReferences(entity.data.requirements, "data.requirements"),
                ...markdownReferences(entity.data.description, "data.description"),
            ];
        case "equipment":
            return markdownReferences(entity.data.description, "data.description");
        case "weapon":
            return [
                ...entity.data.properties.flatMap((property, index): Reference[] => property.entityId ? [{
                    targetId: property.entityId, role: "weapon.property", ordinal: index,
                    field: `data.properties.${index}.entityId`, kinds: ["rule"],
                }] : []),
                ...markdownReferences(entity.data.description, "data.description"),
                ...markdownReferences(entity.data.special, "data.special"),
                ...entity.data.properties.flatMap((property, index) => markdownReferences(property.description, `data.properties.${index}.description`)),
            ];
        case "armor":
            return markdownReferences(entity.data.description, "data.description");
        case "monster": {
            const d = entity.data;
            const actionRefs = (["actions", "bonusActions", "reactions"] as const).flatMap(category =>
                (d[category] ?? []).flatMap((action, index): Reference[] => [
                    ...(action.entityId ? [{ targetId: action.entityId, role: `monster.${category}.entity`, ordinal: index, field: `data.${category}.${index}.entityId` }] : []),
                    ...(action.weaponId ? [{ targetId: action.weaponId, role: `monster.${category}.weapon`, ordinal: index, field: `data.${category}.${index}.weaponId`, kinds: ["weapon"] as const }] : []),
                    ...(typeof action.value === "string" ? markdownReferences(action.value, `data.${category}.${index}.value`) : []),
                ]));
            return [
                ...(d.armors ?? []).flatMap((armor, index): Reference[] => armor.entityId ? [{ targetId: armor.entityId,
                    role: "monster.armor", ordinal: index, field: `data.armors.${index}.entityId`, kinds: ["armor"] }] : []),
                ...d.images.map((targetId, index): Reference => ({ targetId, role: "monster.image", ordinal: index,
                    field: `data.images.${index}`, kinds: ["asset"], image: true })),
                ...actionRefs,
                ...markdownReferences(d.description, "data.description"),
                ...markdownReferences(d.legendary?.description, "data.legendary.description"),
                ...markdownReferences(d.mythic?.description, "data.mythic.description"),
                ...(["description", "action", "effect"] as const).flatMap(key => markdownReferences(d.lair?.[key], `data.lair.${key}`)),
                ...(d.tags ?? []).flatMap((tag, i) => markdownReferences(tag.description, `data.tags.${i}.description`)),
            ];
        }
        case "magic-item": {
            const d = entity.data;
            return [
                ...(d.detailType ?? []).flatMap((v, i): Reference[] => v.entityId ? [{ targetId: v.entityId, role: "magic-item.base", ordinal: i, field: `data.detailType.${i}.entityId`, kinds: ["weapon", "armor", "equipment"] }] : []),
                ...(d.images ?? []).map((targetId, i): Reference => ({ targetId, role: "magic-item.image", ordinal: i, field: `data.images.${i}`, kinds: ["asset"], image: true })),
                ...markdownReferences(d.description, "data.description"),
                ...(d.detailCustomization ?? []).flatMap((value, i) => markdownReferences(value, `data.detailCustomization.${i}`)),
            ];
        }
        case "race":
        case "subrace": {
            const d = entity.data;
            return [
                ...(entity.kind === "subrace" ? [{ targetId: entity.data.parentId, role: "subrace.race", ordinal: 0, field: "data.parentId", kinds: ["race"] as const }] : []),
                ...(d.imageId ? [{ targetId: d.imageId, role: "race.image", ordinal: 0, field: "data.imageId", kinds: ["asset"] as const, image: true }] : []),
                ...markdownReferences(d.description, "data.description"),
                ...d.skills.flatMap((v, i) => markdownReferences(v.description, `data.skills.${i}.description`)),
                ...(d.additionalSections ?? []).flatMap((v, i) => markdownReferences(v.markdown, `data.additionalSections.${i}.markdown`)),
            ];
        }
        case "background": {
            const d = entity.data;
            return [
                ...markdownReferences(d.description, "data.description"), ...markdownReferences(d.toolOwnership, "data.toolOwnership"),
                ...markdownReferences(d.skillDescription, "data.skillDescription"), ...markdownReferences(d.personalization, "data.personalization"),
                ...markdownReferences(d.associatedMarkdown, "data.associatedMarkdown"),
                ...d.equipments.flatMap((value, i) => markdownReferences(value, `data.equipments.${i}`)),
                ...(d.personalizationTables ?? []).flatMap((table, i) => [
                    ...table.thead.flatMap((value, j) => markdownReferences(value, `data.personalizationTables.${i}.thead.${j}`)),
                    ...table.tbody.flatMap((row, j) => row.flatMap((value, k) => markdownReferences(value, `data.personalizationTables.${i}.tbody.${j}.${k}`))),
                ]),
            ];
        }
        case "class":
            return markdownReferences(entity.data.content, "data.content");
        case "subclass":
            return [{ targetId: entity.data.parentId, role: "subclass.class", ordinal: 0, field: "data.parentId", kinds: ["class"] },
                ...markdownReferences(entity.data.content, "data.content")];
        case "rule-group":
            return [
                ...(entity.data.parentId ? [{ targetId: entity.data.parentId, role: "rule.parent", ordinal: 0,
                    field: "data.parentId", kinds: ["rule-group"] as const }] : []),
                ...markdownReferences(entity.data.description, "data.description"),
            ];
        case "rule":
        case "condition":
            return [
                ...(entity.data.groupId ? [{ targetId: entity.data.groupId, role: "rule.group", ordinal: 0,
                    field: "data.groupId", kinds: ["rule-group"] as const }] : []),
                ...markdownReferences(entity.data.description, "data.description"),
            ];
        case "asset":
            return [];
    }
}

function targetIssue(
    reference: Reference,
    target: ReferenceTarget | undefined,
    ruleset: PackManifest["ruleset"],
): ReferenceIssue | undefined {
    if (!target) return "missing-target";
    if (target.availability) return target.availability;
    if (target.ruleset !== ruleset) return "wrong-ruleset";
    if (reference.kinds && !reference.kinds.some(kind => kind === target.kind)) return "wrong-kind";
    if (reference.audio && !target.mediaType?.startsWith("audio/")) return "wrong-media-type";
    if (reference.image && !target.mediaType?.startsWith("image/")) return "wrong-media-type";
}

export function validateReferences(
    manifest: PackManifest,
    entities: readonly PackEntity[],
    resolve?: ResolveExternalEntity,
): ReferenceDiagnostic[] {
    const parents = new Map<string, string>();
    for (const entity of entities) {
        if (entity.kind === "rule-group" && entity.data.parentId) parents.set(entity.entityId, entity.data.parentId);
    }
    const complete = new Set<string>();
    for (const start of parents.keys()) {
        const path = new Set<string>();
        let id: string | undefined = start;
        while (id && parents.has(id) && !complete.has(id)) {
            if (path.has(id)) throw new Error(`Cyclic rule hierarchy: ${id}`);
            path.add(id);
            id = parents.get(id);
        }
        for (const visited of path) complete.add(visited);
    }
    const local = new Map<string, ReferenceTarget>();
    for (const entity of entities) {
        if (entity.kind === "weapon" && entity.data.mastery2024 !== undefined && manifest.ruleset !== "2024") {
            throw new Error(`Weapon mastery requires edition 2024: ${entity.entityId}`);
        }
        if (!entity.entityId.startsWith(`${manifest.packId}:`)) {
            throw new Error(`Entity ID prefix does not match manifest packId: ${entity.entityId}`);
        }
        if (local.has(entity.entityId)) throw new Error(`Duplicate entity ID: ${entity.entityId}`);
        local.set(entity.entityId, {
            kind: entity.kind,
            ruleset: manifest.ruleset,
            mediaType: entity.kind === "asset" ? entity.data.mediaType : undefined,
        });
    }

    const declared = new Set(manifest.dependencies.map(({ packId }) => packId));
    const used = new Set<string>();
    const diagnostics: ReferenceDiagnostic[] = [];
    for (const entity of entities) {
        const sourceId = entity.entityId;
        for (const reference of referencesOf(entity)) {
            const { field, targetId } = reference;
            if (!entityIdSchema.safeParse(targetId).success) {
                throw new Error(`Invalid entity reference in ${sourceId} (${field}): ${targetId}`);
            }
            const packId = targetId.slice(0, targetId.indexOf(":"));
            if (packId === manifest.packId) {
                const issue = targetIssue(reference, local.get(targetId), manifest.ruleset);
                if (issue) throw new Error(`Invalid local reference in ${sourceId} (${field}): ${targetId} (${issue})`);
                continue;
            }

            if (!declared.has(packId)) {
                throw new Error(`Missing dependency ${packId} for ${sourceId} (${field}): ${targetId}`);
            }
            used.add(packId);
            const code = targetIssue(reference, resolve?.(targetId), manifest.ruleset);
            if (code) diagnostics.push({ code, sourceId, targetId, field });
        }
    }

    for (const packId of declared) {
        if (!used.has(packId)) throw new Error(`Unused dependency: ${packId}`);
    }
    return diagnostics;
}
