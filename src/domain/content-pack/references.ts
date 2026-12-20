import { fromMarkdown } from "mdast-util-from-markdown";
import { entityIdSchema } from "./schemas";
import type { PackEntity, PackManifest } from "./schemas";

type MarkdownNode = ReturnType<typeof fromMarkdown>["children"][number];
type TargetKind = PackEntity["kind"] | "class" | "subclass" | "encounter";

export interface ReferenceTarget {
    ruleset: PackManifest["ruleset"];
    kind: string;
    mediaType?: string;
}

export type ResolveExternalEntity = (entityId: string) => ReferenceTarget | undefined;
type ReferenceIssue = "missing-target" | "wrong-ruleset" | "wrong-kind" | "wrong-media-type";

export interface ReferenceDiagnostic {
    code: ReferenceIssue;
    sourceId: string;
    targetId: string;
    field: string;
}

interface Reference {
    targetId: string;
    field: string;
    kinds?: readonly TargetKind[];
    audio?: boolean;
}

function markdownReferences(value: string | undefined, field: string): Reference[] {
    if (!value || (!value.includes("[") && !value.includes("<"))) {
        return [];
    }

    const definitions = new Map<string, string>();
    const links: { destination: string; indirect?: boolean; embed?: boolean }[] = [];
    const pending: MarkdownNode[] = [...fromMarkdown(value).children].reverse();
    while (pending.length) {
        const node = pending.pop()!;
        switch (node.type) {
            case "definition":
                if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
                break;
            case "link":
            case "image":
                links.push({ destination: node.url, embed: node.type === "image" });
                break;
            case "linkReference":
            case "imageReference":
                links.push({
                    destination: node.identifier,
                    indirect: true,
                    embed: node.type === "imageReference",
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
    for (const { destination, indirect, embed } of links) {
        const url = indirect ? definitions.get(destination) : destination;
        if (url?.startsWith("dnd:")) {
            references.push({
                targetId: url.slice(4),
                field,
                kinds: embed ? ["note", "asset"] : undefined,
            });
        }
    }
    return references;
}

function referencesOf(entity: PackEntity): Reference[] {
    switch (entity.kind) {
        case "spell":
            return [
                ...(entity.data.classes ?? []).map(({ entityId }, index) =>
                    ({ targetId: entityId, field: `data.classes.${index}.entityId`, kinds: ["class"] as const })),
                ...(entity.data.subclasses ?? []).map(({ entityId }, index) =>
                    ({ targetId: entityId, field: `data.subclasses.${index}.entityId`, kinds: ["subclass"] as const })),
                ...markdownReferences(entity.data.description, "data.description"),
                ...markdownReferences(entity.data.upper, "data.upper"),
            ];
        case "scene": {
            const { noteId, trackId, encounterIds, description } = entity.data;
            const refs: Reference[] = encounterIds.map((targetId, index) =>
                ({ targetId, field: `data.encounterIds.${index}`, kinds: ["encounter"] }));
            if (noteId) refs.push({ targetId: noteId, field: "data.noteId", kinds: ["note"] });
            if (trackId) refs.push({ targetId: trackId, field: "data.trackId", kinds: ["track"] });
            return refs.concat(markdownReferences(description, "data.description"));
        }
        case "track": {
            const { normalAudioId, combatAudioId } = entity.data;
            const refs: Reference[] = [];
            if (normalAudioId) refs.push({ targetId: normalAudioId, field: "data.normalAudioId", kinds: ["asset"], audio: true });
            if (combatAudioId) refs.push({ targetId: combatAudioId, field: "data.combatAudioId", kinds: ["asset"], audio: true });
            return refs;
        }
        case "note":
            return markdownReferences(entity.data.markdown, "data.markdown");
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
    if (target.ruleset !== ruleset) return "wrong-ruleset";
    if (reference.kinds && !reference.kinds.some(kind => kind === target.kind)) return "wrong-kind";
    if (reference.audio && !target.mediaType?.startsWith("audio/")) return "wrong-media-type";
}

export function validateReferences(
    manifest: PackManifest,
    entities: readonly PackEntity[],
    resolve?: ResolveExternalEntity,
): ReferenceDiagnostic[] {
    const local = new Map<string, ReferenceTarget>();
    for (const entity of entities) {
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
