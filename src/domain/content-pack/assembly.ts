import { applyTextEdits, linkDestinationEdits } from "./markdown";
import { referencesOf, validateReferences } from "./references";
import { packEntitySchema, packManifestSchema, type PackEntity, type PackManifest } from "./schemas";

export function assembleEntities(input: PackManifest, originals: readonly PackEntity[]) {
    const idMap = new Map<string, string>();
    const used = new Set<string>();
    const originalsById = new Set(originals.map(entity => entity.entityId));
    for (const entity of originals) {
        for (const ref of referencesOf(entity)) {
            if (ref.targetId.startsWith(`${input.packId}:`) && !originalsById.has(ref.targetId)) {
                throw new Error(`Недоступная ссылка использует ID нового пакета: ${ref.targetId}`);
            }
        }
    }
    for (const entity of originals) {
        if (idMap.has(entity.entityId)) throw new Error(`Повтор выбранной карточки: ${entity.entityId}`);
        const local = entity.entityId.split(":")[1];
        let candidate = local;
        for (let suffix = 2; used.has(candidate); suffix++) {
            const label = `-${suffix}`;
            candidate = local.slice(0, 96 - label.length) + label;
        }
        used.add(candidate);
        idMap.set(entity.entityId, `${input.packId}:${candidate}`);
    }

    const entities = originals.map(original => {
        const entity = structuredClone(original);
        entity.entityId = idMap.get(original.entityId)!;
        const markdownFields = new Set<string>();
        for (const ref of referencesOf(original)) {
            if (ref.role.startsWith("markdown.")) {
                if (idMap.has(ref.targetId)) markdownFields.add(ref.field);
            } else {
                const replacement = idMap.get(ref.targetId);
                if (replacement) {
                    const { parent, key } = propertyAt(entity, ref.field);
                    parent[key] = replacement;
                }
            }
        }
        for (const field of markdownFields) {
            const { parent, key } = propertyAt(entity, field);
            const markdown = String(parent[key]);
            parent[key] = applyTextEdits(markdown, linkDestinationEdits(markdown, url => {
                if (!url.startsWith("dnd:")) return;
                const hash = url.indexOf("#");
                const targetId = url.slice(4, hash < 0 ? undefined : hash);
                const replacement = idMap.get(targetId);
                if (replacement) return `dnd:${replacement}${hash < 0 ? "" : url.slice(hash)}`;
            }));
        }
        return packEntitySchema.parse(entity);
    });
    const usedPacks = new Set(entities.flatMap(entity => referencesOf(entity).map(ref => ref.targetId.split(":")[0])));
    usedPacks.delete(input.packId);
    const dependencies = [...usedPacks].sort().map(packId => input.dependencies.find(dep => dep.packId === packId) ?? { packId });
    const manifest = packManifestSchema.parse({ ...input, version: 1, dependencies });
    validateReferences(manifest, entities);
    return { manifest, entities, idMap };
}

function propertyAt(entity: PackEntity, path: string): { parent: Record<string, unknown>; key: string } {
    const fields = path.split(".");
    const key = fields.pop()!;
    const parent = fields.reduce<Record<string, unknown>>((value, field) => value[field] as Record<string, unknown>,
        entity as unknown as Record<string, unknown>);
    return { parent, key };
}
