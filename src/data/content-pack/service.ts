import { assembleEntities } from "../../domain/content-pack/assembly";
import { randomUUID } from "node:crypto";
import type { Database, SqlValue } from "sql.js";
import { byteArraySource, entityIdSchema, openPack, packEntitySchema, packIdSchema, packLimits, packManifestSchema, writePack } from "../../domain/content-pack";
import type { PackEntity, PackManifest, PackReader, PackSource, ReferenceDiagnostic, ResolveExternalEntity } from "../../domain/content-pack";
import { referencesOf, validateReferences } from "../../domain/content-pack/references";
import type { V2Database } from "./database";
import type { CatalogFilter } from "./rows";
import { listCatalog, readEntity, readPackEntities, writeEntity } from "./rows";
import { sha256 } from "./storage";
import type { PackStorage } from "./storage";

interface PublishedPack {
    version: number;
    path: string;
    digest: string;
}

interface InstalledPack extends PublishedPack {
    manifest: PackManifest;
    generation: number;
}

interface AssetFile {
    path: string;
    digest: string;
    length: number;
}

export interface IncomingUse {
    sourceId: string;
    sourceName: string;
    targetId: string;
    field: string;
}

export interface PackSummary {
    manifest: PackManifest;
    enabled: boolean;
    changes: number;
    published: boolean;
}

export class PackDeletionConflict extends Error {
    constructor(readonly uses: IncomingUse[]) {
        super("Удаление заблокировано. Уберите ссылки или отмените удаление.\n" + uses.map(use =>
            `${use.sourceName} (${use.sourceId}), ${use.field} → ${use.targetId}`).join("\n"));
        this.name = "PackDeletionConflict";
    }
}

export class PackFileUnavailable extends Error {
    constructor(readonly path: string) {
        super(`Управляемый файл недоступен или повреждён: ${path}. Повторно импортируйте проверенную копию пакета.`);
        this.name = "PackFileUnavailable";
    }
}

export class PackReplacementConfirmationRequired extends Error {
    constructor(readonly installedVersion: number, readonly incoming: PackManifest) {
        super(`Заменить пакет «${incoming.title}» версии ${installedVersion} на версию ${incoming.version}?`);
        this.name = "PackReplacementConfirmationRequired";
    }
}

class StalePublication extends Error {
    constructor() {
        super("Пакет изменился во время сборки. Повторите сохранение.");
        this.name = "StalePublication";
    }
}

type EntityLookup =
    | { status: "missing" | "deleted" | "disabled" | "wrong-ruleset" | "wrong-kind" | "wrong-media-type" }
    | { status: "available"; entity: PackEntity; revision: string };

function rows(db: Database, sql: string, values: SqlValue[] = []): SqlValue[][] {
    return db.exec(sql, values)[0]?.values ?? [];
}

function rejectRuleCycles(db: Database): void {
    const cycle = rows(db, `WITH RECURSIVE walk(start_pack, start_local, pack_id, local_id) AS (
        SELECT r.from_pack_id, r.from_local_id, r.to_pack_id, r.to_local_id
        FROM entity_refs r JOIN entities e ON e.pack_id = r.from_pack_id AND e.local_id = r.from_local_id
        WHERE r.role = 'rule.parent' AND e.kind = 'rule-group'
        UNION
        SELECT w.start_pack, w.start_local, r.to_pack_id, r.to_local_id
        FROM walk w JOIN entity_refs r ON r.from_pack_id = w.pack_id AND r.from_local_id = w.local_id
        JOIN entities e ON e.pack_id = r.from_pack_id AND e.local_id = r.from_local_id
        WHERE r.role = 'rule.parent' AND e.kind = 'rule-group'
    ) SELECT start_pack, start_local FROM walk WHERE start_pack = pack_id AND start_local = local_id LIMIT 1`)[0];
    if (cycle) throw new Error(`Cyclic rule hierarchy: ${cycle[0]}:${cycle[1]}`);
}

function splitId(id: string): [string, string] {
    entityIdSchema.parse(id);
    const separator = id.indexOf(":");
    return [id.slice(0, separator), id.slice(separator + 1)];
}

function installedPack(db: Database, packId: string): InstalledPack | undefined {
    const row = rows(db, `SELECT published_version, snapshot_path, snapshot_sha256, coalesce(published_manifest_json, draft_metadata_json), draft_generation
        FROM packs WHERE pack_id = ?`, [packId])[0];
    if (!row) return;
    return {
        version: Number(row[0]), path: row[1] === null ? "" : String(row[1]), digest: row[2] === null ? "" : String(row[2]),
        manifest: JSON.parse(String(row[3])) as PackManifest, generation: Number(row[4]),
    };
}

function receipt(db: Database, packId: string, operationId: string): PublishedPack | undefined {
    const row = rows(db, `SELECT version, snapshot_path, snapshot_sha256 FROM pack_publish_receipts
        WHERE pack_id = ? AND operation_id = ?`, [packId, operationId])[0];
    if (row) return { version: Number(row[0]), path: String(row[1]), digest: String(row[2]) };
}

function remember(db: Database, packId: string, operationId: string, result: PublishedPack): void {
    db.run(`INSERT INTO pack_publish_receipts (pack_id, operation_id, version, snapshot_path, snapshot_sha256)
        VALUES (?, ?, ?, ?, ?)`, [packId, operationId, result.version, result.path, result.digest]);
}

function resolveReference(db: Database): ResolveExternalEntity {
    return id => {
        const row = rows(db, `SELECT e.kind, p.ruleset, a.media_type, p.enabled, c.change_kind FROM entities e
            JOIN packs p USING (pack_id) LEFT JOIN assets a USING (pack_id, local_id)
            LEFT JOIN entity_changes c USING (pack_id, local_id)
            WHERE e.pack_id = ? AND e.local_id = ?`, splitId(id))[0];
        if (row) return {
            kind: String(row[0]), ruleset: row[1] as PackManifest["ruleset"],
            mediaType: row[2] === null ? undefined : String(row[2]),
            availability: row[4] === "delete" ? "deleted-target" : row[3] !== 1 ? "disabled-target" : undefined,
        };
    };
}

function entityState(db: Database, ids: [string, string]): SqlValue[] | undefined {
    return rows(db, `SELECT e.revision, c.change_kind, c.previous_change_kind, p.enabled, e.kind
        FROM entities e JOIN packs p USING (pack_id) LEFT JOIN entity_changes c USING (pack_id, local_id)
        WHERE e.pack_id = ? AND e.local_id = ?`, ids)[0];
}

function checkRevision(state: SqlValue[] | undefined, expected: string | undefined): void {
    if (expected !== undefined && expected !== state?.[0]) {
        throw new Error("Карточка изменилась. Откройте её заново.");
    }
}

function markChange(db: Database, [packId, localId]: [string, string], kind: string, previous: SqlValue = null): void {
    db.run(`INSERT INTO entity_changes (pack_id, local_id, change_kind, previous_change_kind) VALUES (?, ?, ?, ?)
        ON CONFLICT (pack_id, local_id) DO UPDATE SET
        change_kind = excluded.change_kind, previous_change_kind = excluded.previous_change_kind`, [packId, localId, kind, previous]);
    db.run("UPDATE packs SET draft_generation = draft_generation + 1 WHERE pack_id = ?", [packId]);
}

function checkReplacement(db: Database, current: InstalledPack, incoming: PackManifest, confirmed: boolean): void {
    if (incoming.ruleset !== current.manifest.ruleset || incoming.version <= current.version) {
        throw new Error("Для замены требуется пакет более новой версии той же редакции.");
    }
    if (rows(db, "SELECT 1 FROM entity_changes WHERE pack_id = ? LIMIT 1", [incoming.packId]).length) {
        throw new Error("В пакете есть локальные правки. Сохраните их перед заменой.");
    }
    if (!confirmed) throw new PackReplacementConfirmationRequired(current.version, incoming);
}

function incomingUses(result: SqlValue[][]): IncomingUse[] {
    return result.map(([fromPack, fromLocal, name, toPack, toLocal, field]) => ({
        sourceId: `${fromPack}:${fromLocal}`, sourceName: String(name), targetId: `${toPack}:${toLocal}`, field: String(field),
    }));
}

function blockers(db: Database, packId: string, localId?: string): IncomingUse[] {
    const source = localId === undefined ? "pending_deletion_blockers" : "entity_delete_blockers";
    const conditions = localId === undefined ? [packId] : [packId, localId];
    return incomingUses(rows(db, `SELECT from_pack_id, from_local_id, source_name, to_pack_id, to_local_id, field_path
        FROM ${source} WHERE to_pack_id = ?${localId === undefined ? "" : " AND to_local_id = ?"}
        ORDER BY from_pack_id, from_local_id, field_path`, conditions));
}

function externalUses(db: Database, packId: string): IncomingUse[] {
    return incomingUses(rows(db, `SELECT l.from_pack_id, l.from_local_id, coalesce(e.name_ru, e.name_en),
        l.to_pack_id, l.to_local_id, l.field_path
        FROM entity_link_targets l JOIN entities e ON e.pack_id = l.from_pack_id AND e.local_id = l.from_local_id
        WHERE l.to_pack_id = ? AND l.from_pack_id <> ?
        ORDER BY l.from_pack_id, l.from_local_id, l.field_path`, [packId, packId]));
}

function rejectUses(uses: IncomingUse[]): void {
    if (uses.length) throw new PackDeletionConflict(uses);
}

function draftAsset(db: Database, ids: [string, string]): AssetFile | undefined {
    const row = rows(db, "SELECT blob_path, sha256, byte_length FROM draft_assets WHERE pack_id = ? AND local_id = ?", ids)[0];
    if (row) return { path: String(row[0]), digest: String(row[1]), length: Number(row[2]) };
}

function combine(blocks: Uint8Array[], length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const block of blocks) {
        bytes.set(block, offset);
        offset += block.byteLength;
    }
    if (offset !== length) throw new Error("Размер вложения не совпадает с метаданными.");
    return bytes;
}

async function assetBytes(reader: PackReader, id: string, length: number): Promise<Uint8Array> {
    const blocks: Uint8Array[] = [];
    for await (const block of reader.readAsset(id)) blocks.push(block);
    return combine(blocks, length);
}

export class ContentPackService {
    private readonly saves = new Map<string, Promise<unknown>>();

    constructor(private readonly database: V2Database, private readonly storage: PackStorage) {}

    readSnapshot<T>(reader: (db: Database) => T): T { return this.database.read(reader); }

    /** Run catalog edits and the caller's journal write in one published SQLite generation. */
    atomic<T>(callback: (service: ContentPackService, candidate: Database) => Promise<T>): Promise<T> {
        return this.track(() => this.database.write(async candidate => {
            let active = true;
            const assertActive = () => { if (!active) throw new Error("Транзакция пакета уже завершена."); };
            const scopedDatabase = {
                read: <R>(reader: (db: Database) => R): R => { assertActive(); return reader(candidate); },
                write: async <R>(writer: (db: Database) => R | Promise<R>): Promise<R> => { assertActive(); return writer(candidate); },
                subscribe: () => () => {},
            } as unknown as V2Database;
            const scoped = new ContentPackService(scopedDatabase, this.storage);
            const allowed = new Set(["get", "getVisible", "list", "subscribe", "catalogRuleset", "favoriteIds", "edit", "editVisible", "createVisible", "removeVisible"]);
            const restricted = new Proxy(scoped, { get(target, key) {
                assertActive();
                if (key === "then") return undefined;
                if (typeof key !== "string" || !allowed.has(key)) throw new Error("Операция недоступна внутри транзакции каталога.");
                const value = Reflect.get(target, key, target);
                if (typeof value !== "function") return value;
                return (...args: unknown[]) => {
                    assertActive();
                    if (["edit", "editVisible", "createVisible"].includes(key) && (args[0] as PackEntity)?.kind === "asset") throw new Error("Вложения недоступны внутри транзакции каталога.");
                    if (key === "removeVisible" && target.getVisible(String(args[0]))?.entity.kind === "asset") throw new Error("Вложения недоступны внутри транзакции каталога.");
                    return value.apply(target, args);
                };
            } });
            try {
                const result = await callback(restricted, candidate);
                if (scoped.active.size) {
                    await scoped.close();
                    throw new Error("Все операции внутри транзакции должны быть завершены.");
                }
                return result;
            } finally { await scoped.close(); active = false; }
        }));
    }

    private readonly active = new Set<Promise<unknown>>();
    private closing = false;

    private track<T>(operation: () => Promise<T>): Promise<T> {
        if (this.closing) return Promise.reject(new Error("Сервис пакетов закрывается."));
        let pending: Promise<T>;
        try { pending = operation(); }
        catch (error) { return Promise.reject(error); }
        this.active.add(pending);
        void pending.then(() => this.active.delete(pending), () => this.active.delete(pending));
        return pending;
    }

    async close(): Promise<void> {
        this.closing = true;
        await Promise.allSettled([...this.active]);
    }

    createPack(input: PackManifest): Promise<void> { return this.track(() => this.createPackOperation(input)); }
    setPackEnabled(packId: string, enabled: boolean): Promise<void> { return this.track(() => this.setPackEnabledOperation(packId, enabled)); }
    setCatalog(ruleset: PackManifest["ruleset"], packId?: string, enabled?: boolean): Promise<void> {
        return this.track(() => this.setCatalogOperation(ruleset, packId, enabled));
    }
    remove(id: string, expectedRevision?: string): Promise<void> { return this.track(() => this.removeOperation(id, expectedRevision)); }
    removeVisible(id: string, expectedRevision: string): Promise<void> {
        return this.track(() => this.removeOperation(id, expectedRevision, true));
    }
    undoDelete(id: string): Promise<void> { return this.track(() => this.undoDeleteOperation(id)); }
    inspectPack(bytes: Uint8Array): Promise<PackManifest> { return this.track(() => this.inspectPackOperation(bytes)); }
    unpublishedTargetsInSnapshot(packId: string, bytes: Uint8Array): Promise<IncomingUse[]> {
        return this.track(() => this.unpublishedTargetsInSnapshotOperation(packId, bytes));
    }
    discardChanges(packId: string): Promise<void> { return this.track(() => this.discardChangesOperation(packId)); }
    deletePack(packId: string): Promise<void> { return this.track(() => this.deletePackOperation(packId)); }
    importPack(bytes: Uint8Array, options: { replace?: boolean } = {}): Promise<{ manifest: PackManifest; diagnostics: ReferenceDiagnostic[] }> {
        return this.track(() => this.importPackOperation(bytes, options));
    }
    edit(input: PackEntity, expectedRevision?: string, bytes?: Uint8Array): Promise<void> {
        return this.track(() => this.editOperation(input, expectedRevision, bytes));
    }
    attachTrackAudio(track: Extract<PackEntity, { kind: "track" }>, expectedRevision: string,
        slot: "normalAudioId" | "combatAudioId", fileName: string, mediaType: string, bytes: Uint8Array): Promise<void> {
        return this.track(async () => {
            const ids = splitId(track.entityId);
            const asset = packEntitySchema.parse({
                entityId: `${ids[0]}:audio-${randomUUID()}`, kind: "asset", name: { ru: fileName },
                data: { fileName, mediaType, byteLength: bytes.byteLength },
            });
            if (!mediaType.startsWith("audio/")) throw new Error("Выберите аудиофайл.");
            const next = packEntitySchema.parse({ ...track, data: { ...track.data, [slot]: asset.entityId } });
            const assetIds = splitId(asset.entityId);
            const file = await this.pinAsset(assetIds[0], asset, bytes);
            let mayBePublished = false;
            try {
                await this.database.write(db => {
                    const state = entityState(db, ids);
                    checkRevision(state, expectedRevision);
                    if (!state || state[1] === "delete" || state[4] !== "track") throw new Error("Трек недоступен.");
                    writeEntity(db, asset, randomUUID());
                    this.recordDraftAsset(db, assetIds, file);
                    markChange(db, assetIds, "create");
                    writeEntity(db, next, randomUUID());
                    markChange(db, ids, state[1] === "create" ? "create" : "update");
                }, () => { mayBePublished = true; });
            } catch (error) {
                if (!mayBePublished) await this.storage.remove(file.path).catch(() => {});
                throw error;
            }
        });
    }

    editVisible(input: PackEntity, expectedRevision: string): Promise<void> {
        return this.track(() => this.editOperation(input, expectedRevision, undefined, false, true));
    }
    createVisible(input: PackEntity): Promise<void> {
        return this.track(() => this.editOperation(input, undefined, undefined, true, true));
    }
    setFavorite(id: string, favorite: boolean): Promise<void> {
        return this.track(async () => {
            const ids = splitId(id);
            await this.database.write(db => {
                if (favorite) {
                    if (!rows(db, "SELECT 1 FROM catalog_entities WHERE pack_id = ? AND local_id = ?", ids).length) {
                        throw new Error("Карточка недоступна в текущем каталоге.");
                    }
                    db.run("INSERT OR IGNORE INTO favorites (pack_id, local_id, added_at) VALUES (?, ?, ?)", [...ids, Date.now()]);
                } else db.run("DELETE FROM favorites WHERE pack_id = ? AND local_id = ?", ids);
            });
        });
    }
    save(packId: string, operationId: string): Promise<{ version: number; path: string }> {
        return this.track(() => this.saveOperation(packId, operationId));
    }
    exportPack(packId: string): Promise<Uint8Array> { return this.track(() => this.exportPackOperation(packId)); }
    asset(id: string): Promise<Uint8Array> { return this.track(() => this.assetOperation(id)); }

    assemble(input: PackManifest, selectedIds: readonly string[], additions: readonly PackEntity[] = [],
        attached: ReadonlyMap<string, Uint8Array> = new Map()): Promise<{ bytes: Uint8Array; idMap: ReadonlyMap<string, string>; diagnostics: ReferenceDiagnostic[] }> {
        return this.track(async () => {
            const { assembly, imported, selected } = this.prepareAssembly(input, selectedIds, additions);
            const assets = new Map<string, PackSource>();
            for (const [id, { entity }] of selected) {
                if (entity.kind !== "asset") continue;
                const bytes = imported.has(id) ? attached.get(id) : await this.assetOperation(id);
                if (!bytes) throw new Error(`Байты вложения не найдены: ${id}`);
                assets.set(splitId(assembly.idMap.get(id)!)[1], byteArraySource(Uint8Array.from(bytes)));
            }
            const blocks: Uint8Array[] = [];
            let length = 0;
            await writePack({ manifest: assembly.manifest, entities: assembly.entities, assets }, { async write(bytes) {
                blocks.push(bytes);
                length += bytes.length;
            } });
            const bytes = combine(blocks, length);
            const assertOriginals = (db: Database) => {
                for (const [id, { revision }] of selected) {
                    if (revision === undefined) continue;
                    const state = entityState(db, splitId(id));
                    checkRevision(state, revision);
                    if (state?.[1] === "delete" || state?.[3] !== 1) throw new Error(`Карточка недоступна для копирования: ${id}`);
                }
            };
            const { diagnostics } = await this.importPackOperation(bytes, {}, assertOriginals);
            return { bytes, idMap: assembly.idMap, diagnostics };
        });
    }

    describeAssembly(input: PackManifest, selectedIds: readonly string[], additions: readonly PackEntity[] = []) {
        const { assembly } = this.prepareAssembly(input, selectedIds, additions);
        const diagnostics = this.database.read(db => validateReferences(assembly.manifest, assembly.entities, resolveReference(db)));
        return { ...assembly, diagnostics };
    }

    private prepareAssembly(input: PackManifest, selectedIds: readonly string[], additions: readonly PackEntity[]) {
        const manifest = packManifestSchema.parse(input);
        if (this.packs().some(pack => pack.manifest.packId === manifest.packId)) throw new Error("Идентификатор пакета уже занят.");
        const imported = new Map(additions.map(input => {
            const entity = packEntitySchema.parse(input);
            return [entity.entityId, entity];
        }));
        if (imported.size !== additions.length) throw new Error("Повтор ID переносимой карточки.");
        const selected = this.database.read(db => {
            const sources = new Map<string, { entity: PackEntity; revision?: string }>();
            const resolve = resolveReference(db);
            const ids = [...new Set([...selectedIds, ...imported.keys()])];
            for (const id of ids) {
                if (sources.has(id)) continue;
                const entry = imported.get(id);
                const state = entityState(db, splitId(id));
                if (entry && state) throw new Error(`ID переноса уже используется: ${id}`);
                if (!entry && (!state || state[1] === "delete" || state[3] !== 1 || resolve(id)?.ruleset !== manifest.ruleset)) {
                    throw new Error(`Карточка недоступна для копирования: ${id}`);
                }
                const entity = entry ?? readEntity(db, id);
                if (!entity) throw new Error(`Карточка недоступна: ${id}`);
                sources.set(id, { entity, revision: entry ? undefined : String(state?.[0]) });
                for (const ref of referencesOf(entity)) {
                    const target = resolve(ref.targetId);
                    if (target?.kind === "asset" && !target.availability && target.ruleset === manifest.ruleset
                        && (!ref.kinds || ref.kinds.includes("asset"))
                        && (!ref.audio || target.mediaType?.startsWith("audio/"))
                        && (!ref.image || target.mediaType?.startsWith("image/"))) {
                        ids.push(ref.targetId);
                    }
                }
            }
            return sources;
        });
        if (!selected.size) throw new Error("Выберите хотя бы одну карточку или заметку.");
        const assembly = assembleEntities(manifest, [...selected.values()].map(({ entity }) => entity));
        return { assembly, selected, imported };
    }

    subscribe(listener: () => void): () => void {
        return this.database.subscribe(listener);
    }

    packs(): PackSummary[] {
        return this.database.read(db => rows(db, `SELECT coalesce(p.published_manifest_json, p.draft_metadata_json), p.enabled,
            (SELECT count(*) FROM entity_changes c WHERE c.pack_id = p.pack_id), p.published_version
            FROM packs p ORDER BY p.pack_id`).map(([manifest, enabled, changes, version]) => ({
                manifest: JSON.parse(String(manifest)) as PackManifest, enabled: enabled === 1, changes: Number(changes), published: version !== null,
            })));
    }

    private async createPackOperation(input: PackManifest): Promise<void> {
        const manifest = packManifestSchema.parse(input);
        if (manifest.version !== 1) throw new Error("Начальная версия пакета должна быть равна 1.");
        // A recreated draft must not share the generation of an earlier pack
        // with the same ID while that pack's publication is still in flight.
        const generation = Number.parseInt(randomUUID().replace(/-/g, "").slice(0, 12), 16);
        await this.database.write(db => {
            if (installedPack(db, manifest.packId)) throw new Error("Пакет с таким ID уже существует.");
            db.run("INSERT INTO packs (pack_id, ruleset, draft_metadata_json, draft_generation) VALUES (?, ?, ?, ?)",
                [manifest.packId, manifest.ruleset, JSON.stringify(manifest), generation]);
        });
    }

    private async setPackEnabledOperation(packId: string, enabled: boolean): Promise<void> {
        await this.database.write(db => {
            if (!installedPack(db, packId)) throw new Error("Пакет не установлен.");
            db.run("UPDATE packs SET enabled = ? WHERE pack_id = ?", [Number(enabled), packId]);
        });
    }

    dependents(packId: string): string[] {
        const declared = this.packs().filter(pack => pack.manifest.dependencies.some(dependency => dependency.packId === packId))
            .map(pack => pack.manifest.packId);
        const linked = this.database.read(db => rows(db, "SELECT pack_id FROM pack_dependencies WHERE dependency_id = ?", [packId]).map(([id]) => String(id)));
        return Array.from(new Set([...declared, ...linked]));
    }

    unpublishedTargets(packId: string): IncomingUse[] {
        return this.database.read(db => incomingUses(rows(db, `SELECT l.from_pack_id, l.from_local_id,
            coalesce(e.name_ru, e.name_en), l.to_pack_id, l.to_local_id, l.field_path
            FROM entity_link_targets l
            JOIN entities e ON e.pack_id = l.from_pack_id AND e.local_id = l.from_local_id
            JOIN entity_changes target ON target.pack_id = l.to_pack_id AND target.local_id = l.to_local_id
            WHERE l.from_pack_id = ? AND l.to_pack_id <> l.from_pack_id AND target.change_kind = 'create'
              AND NOT EXISTS (SELECT 1 FROM entity_changes source WHERE source.pack_id = l.from_pack_id
                AND source.local_id = l.from_local_id AND source.change_kind = 'delete')
            ORDER BY l.from_local_id, l.field_path`, [packId])));
    }

    private async unpublishedTargetsInSnapshotOperation(packId: string, bytes: Uint8Array): Promise<IncomingUse[]> {
        const reader = await openPack(byteArraySource(bytes));
        if (reader.manifest.packId !== packId) throw new Error("Файл принадлежит другому пакету.");
        const { entities } = await reader.readEntities();
        return this.database.read(db => {
            const result: IncomingUse[] = [];
            for (const entity of entities) for (const reference of referencesOf(entity)) {
                const [targetPack, targetLocal] = splitId(reference.targetId);
                if (targetPack === packId) continue;
                const change = rows(db, "SELECT change_kind, previous_change_kind FROM entity_changes WHERE pack_id = ? AND local_id = ?", [targetPack, targetLocal])[0];
                if (change?.[0] !== "create" && !(change?.[0] === "delete" && change[1] === "create")) continue;
                result.push({ sourceId: entity.entityId, sourceName: entity.name.ru ?? entity.name.en ?? entity.entityId,
                    targetId: reference.targetId, field: reference.position ? `${reference.field}@${reference.position}` : reference.field });
            }
            return result;
        });
    }

    private async inspectPackOperation(bytes: Uint8Array): Promise<PackManifest> {
        const reader = await openPack(byteArraySource(Uint8Array.from(bytes)));
        await reader.readEntities();
        await reader.verifyAssets();
        return reader.manifest;
    }

    isCurrentSnapshot(packId: string, bytes: Uint8Array): boolean {
        const current = this.database.read(db => installedPack(db, packId));
        return !!current?.version && sha256(bytes) === current.digest;
    }

    private async discardChangesOperation(packId: string): Promise<void> {
        const current = this.database.read(db => installedPack(db, packId));
        if (!current) throw new Error("Пакет не установлен.");
        let entities: PackEntity[] = [];
        if (current.version) {
            const reader = await openPack(byteArraySource(await this.checkedFile(current.path, current.digest)));
            entities = (await reader.readEntities()).entities;
            await reader.verifyAssets();
        }
        await this.database.write(db => {
            const latest = installedPack(db, packId);
            if (!latest || latest.generation !== current.generation || latest.path !== current.path) throw new StalePublication();
            const retained = new Map(entities.map(entity => [entity.entityId, entity.kind]));
            const removed = new Set(rows(db, "SELECT local_id, kind FROM entities WHERE pack_id = ?", [packId])
                .map(([localId, kind]) => ({ id: `${packId}:${localId}`, kind: String(kind) }))
                .filter(entity => retained.get(entity.id) !== entity.kind).map(entity => entity.id));
            rejectUses(externalUses(db, packId).filter(use => removed.has(use.targetId)));
            db.run("DELETE FROM entities WHERE pack_id = ?", [packId]);
            db.run("DELETE FROM entity_changes WHERE pack_id = ?", [packId]);
            db.run("DELETE FROM draft_assets WHERE pack_id = ?", [packId]);
            for (const entity of entities) writeEntity(db, entity, randomUUID());
            rejectRuleCycles(db);
            db.run("UPDATE packs SET draft_generation = draft_generation + 1 WHERE pack_id = ?", [packId]);
        });
    }

    private async deletePackOperation(packId: string): Promise<void> {
        packIdSchema.parse(packId);
        const marker = `cleanup/${randomUUID()}.json`;
        await this.writeArtifact(marker, new TextEncoder().encode(JSON.stringify({ packId })));
        await this.database.write(db => {
            if (!installedPack(db, packId)) throw new Error("Пакет не установлен.");
            if (rows(db, "SELECT 1 FROM entity_changes WHERE pack_id = ? LIMIT 1", [packId]).length) throw new Error("В пакете есть локальные правки.");
            db.run("DELETE FROM packs WHERE pack_id = ?", [packId]);
        });
    }

    /** Called before exposing the service, when no readers or writers are active. */
    async cleanupDeletedPacks(): Promise<void> {
        const markers = await this.storage.list("cleanup");
        for (const marker of markers) {
            try {
                const bytes = await this.storage.read(marker);
                if (!bytes) continue;
                const { packId } = JSON.parse(new TextDecoder().decode(bytes)) as { packId: string };
                packIdSchema.parse(packId);
                // Both retained SQLite generations must describe the same current state.
                await this.database.write(() => {});
                const generations = (await this.storage.list("")).filter(path => /^database\.\d+\.\d+\.[a-f0-9]{64}\.sqlite$/.test(path));
                if (generations.length > 2) continue;
                const retained = this.database.read(db => new Set(rows(db, `SELECT snapshot_path FROM packs WHERE pack_id = ? AND snapshot_path IS NOT NULL
                    UNION SELECT snapshot_path FROM pack_publish_receipts WHERE pack_id = ?
                    UNION SELECT blob_path FROM draft_assets WHERE pack_id = ?`, [packId, packId, packId]).map(([path]) => String(path))));
                for (const directory of [`packs/${packId}`, `draft-assets/${packId}`]) {
                    for (const path of await this.storage.list(directory)) if (!retained.has(path)) await this.storage.remove(path);
                }
                await this.storage.remove(marker);
            } catch {
                // A later startup retries; successful deletion remains committed.
            }
        }
    }

    list(filter?: CatalogFilter): PackEntity[] {
        return this.database.read(db => listCatalog(db, filter));
    }

    get(id: string): { entity: PackEntity; revision: string } | undefined {
        const resolved = this.resolve(id);
        if (resolved.status === "available") return { entity: resolved.entity, revision: resolved.revision };
    }

    getVisible(id: string): { entity: PackEntity; revision: string } | undefined {
        const ids = splitId(id);
        return this.database.read(db => {
            const revision = rows(db, "SELECT revision FROM catalog_entities WHERE pack_id = ? AND local_id = ?", ids)[0]?.[0];
            if (revision === undefined) return;
            const entity = readEntity(db, id);
            return entity ? { entity, revision: String(revision) } : undefined;
        });
    }

    favoriteIds(kind: PackEntity["kind"]): string[] {
        return this.database.read(db => rows(db, `SELECT e.entity_id FROM catalog_entities e
            JOIN favorites f USING (pack_id, local_id) WHERE e.kind = ? ORDER BY f.added_at, e.entity_id`, [kind])
            .map(([id]) => String(id)));
    }

    entityKind(id: string): PackEntity["kind"] | undefined {
        const ids = splitId(id);
        return this.database.read(db => entityState(db, ids)?.[4] as PackEntity["kind"] | undefined);
    }

    resolve(id: string): EntityLookup {
        const ids = splitId(id);
        return this.database.read(db => {
            const state = entityState(db, ids);
            if (!state) return { status: "missing" };
            if (state[1] === "delete") return { status: "deleted" };
            if (state[3] !== 1) return { status: "disabled" };
            const entity = readEntity(db, id);
            if (!entity) return { status: "missing" };
            return { status: "available", entity, revision: String(state[0]) };
        });
    }

    resolveLink(sourceId: string, targetId: string, kinds?: PackEntity["kind"][], audio = false, image = false): EntityLookup {
        const source = this.database.read(db => resolveReference(db)(sourceId));
        const target = this.resolve(targetId);
        if (target.status !== "available") return target;
        const targetInfo = this.database.read(db => resolveReference(db)(targetId));
        if (source?.ruleset !== targetInfo?.ruleset) return { status: "wrong-ruleset" };
        if (kinds && !kinds.includes(target.entity.kind)) return { status: "wrong-kind" };
        if (audio && !targetInfo?.mediaType?.startsWith("audio/")) return { status: "wrong-media-type" };
        if (image && !targetInfo?.mediaType?.startsWith("image/")) return { status: "wrong-media-type" };
        return target;
    }

    catalogRuleset(): PackManifest["ruleset"] {
        return this.database.read(db => rows(db, "SELECT active_ruleset FROM catalog_settings WHERE id = 1")[0][0]) as PackManifest["ruleset"];
    }

    private async setCatalogOperation(ruleset: PackManifest["ruleset"], packId?: string, enabled?: boolean): Promise<void> {
        if ((packId === undefined) !== (enabled === undefined)) throw new Error("Укажите пакет и состояние включения.");
        await this.database.write(db => {
            db.run("UPDATE catalog_settings SET active_ruleset = ? WHERE id = 1", [ruleset]);
            if (packId !== undefined && enabled !== undefined) {
                db.run("UPDATE packs SET enabled = ? WHERE pack_id = ?", [Number(enabled), packId]);
            }
        });
    }

    private async importPackOperation(bytes: Uint8Array, options: { replace?: boolean } = {}, assertNewSources?: (db: Database) => void): Promise<{
        manifest: PackManifest; diagnostics: ReferenceDiagnostic[];
    }> {
        const input = Uint8Array.from(bytes);
        const inputReader = await openPack(byteArraySource(input));
        const { manifest } = inputReader;
        const { packId, version } = manifest;
        const path = `packs/${packId}/${version}-${randomUUID()}.dndpack`;
        const digest = sha256(input);
        const active = this.database.read(db => {
            const current = installedPack(db, packId);
            if (assertNewSources && current) throw new Error("Идентификатор пакета уже занят.");
            if (current && current.digest !== digest) checkReplacement(db, current, manifest, options.replace === true);
            return current;
        });
        const existing = active?.digest === digest ? await this.storage.read(active.path) : undefined;
        if (active && existing && sha256(existing) === digest) {
            const { entities } = await inputReader.readEntities();
            const diagnostics = this.database.read(db => {
                if (installedPack(db, packId)?.digest === digest) {
                    rejectRuleCycles(db);
                    return validateReferences(manifest, entities, resolveReference(db));
                }
            });
            if (diagnostics) return { manifest, diagnostics };
        }

        let referencesStagedFile = false;
        let mayBePublished = false;
        try {
            await this.writeArtifact(path, input);
            const reader = await openPack(byteArraySource(await this.checkedFile(path, digest)));
            const { entities } = await reader.readEntities();
            await reader.verifyAssets();
            const imported = await this.database.write(async db => {
                const current = installedPack(db, packId);
                if (assertNewSources && current) throw new Error("Идентификатор пакета уже занят.");
                assertNewSources?.(db);
                if (!current && rows(db, "SELECT 1 FROM packs WHERE pack_id = ?", [packId]).length) {
                    throw new Error("Этот идентификатор занят локальным пакетом.");
                }
                const resolved = validateReferences(manifest, entities, resolveReference(db));
                if (current?.digest === digest) {
                    // Repair the original artifact so older publication receipts still resolve.
                    const activeBytes = await this.storage.read(current.path);
                    if (!activeBytes || sha256(activeBytes) !== digest) {
                        await this.writeArtifact(current.path, input);
                        await this.checkedFile(current.path, digest);
                    }
                    return { diagnostics: resolved, installed: false };
                }
                if (current) {
                    checkReplacement(db, current, manifest, options.replace === true);
                    const next = new Map(entities.map(entity => [entity.entityId, entity.kind]));
                    const removed = new Set(readPackEntities(db, packId)
                        .filter(entity => next.get(entity.entityId) !== entity.kind)
                        .map(entity => entity.entityId));
                    if (removed.size) rejectUses(externalUses(db, packId).filter(use => removed.has(use.targetId)));
                    db.run("DELETE FROM entities WHERE pack_id = ?", [packId]);
                    db.run(`UPDATE packs SET published_version = ?, published_manifest_json = ?, snapshot_path = ?,
                        snapshot_sha256 = ?, draft_generation = draft_generation + 1 WHERE pack_id = ?`,
                    [version, JSON.stringify(manifest), path, digest, packId]);
                } else {
                    db.run(`INSERT INTO packs (pack_id, ruleset, published_version, published_manifest_json, snapshot_path, snapshot_sha256)
                        VALUES (?, ?, ?, ?, ?, ?)`, [packId, manifest.ruleset, version, JSON.stringify(manifest), path, digest]);
                }
                for (const entity of entities) writeEntity(db, entity, randomUUID());
                rejectRuleCycles(db);
                referencesStagedFile = true;
                return { diagnostics: resolved, installed: true };
            }, () => { mayBePublished = referencesStagedFile; });
            if (!imported.installed) await this.storage.remove(path).catch(() => {});
            return { manifest, diagnostics: imported.diagnostics };
        } catch (error) {
            if (!mayBePublished) await this.storage.remove(path).catch(() => {});
            throw error;
        }
    }

    private async editOperation(input: PackEntity, expectedRevision?: string, bytes?: Uint8Array, mustCreate = false, visibleOnly = false): Promise<void> {
        const entity = packEntitySchema.parse(input);
        const ids = splitId(entity.entityId);
        for (const reference of referencesOf(entity)) entityIdSchema.parse(reference.targetId);
        const file = bytes === undefined ? undefined : await this.pinAsset(ids[0], entity, bytes);
        let mayBePublished = false;
        try {
            await this.database.write(db => {
                if (!installedPack(db, ids[0])) throw new Error("Пакет не установлен.");
                if (visibleOnly && !rows(db, `SELECT 1 FROM packs p JOIN catalog_settings s ON s.id = 1
                    WHERE p.pack_id = ? AND p.enabled = 1 AND p.ruleset = s.active_ruleset`, [ids[0]]).length) {
                    throw new Error("Пакет отключён или относится к другой редакции.");
                }
                const state = entityState(db, ids);
                if (mustCreate && state) throw new Error("Этот ID уже занят в пакете.");
                checkRevision(state, expectedRevision);
                if (state?.[1] === "delete") throw new Error("Сначала отмените удаление сущности.");
                if (state && state[4] !== entity.kind) throw new Error("Тип сущности с этим ID уже задан.");
                if (entity.kind === "asset" && !file) {
                    const previous = readEntity(db, entity.entityId);
                    if (previous?.kind !== "asset" || previous.data.byteLength !== entity.data.byteLength) {
                        throw new Error("Закрепите байты нового или изменённого вложения.");
                    }
                }
                writeEntity(db, entity, randomUUID());
                if (entity.kind === "rule-group") rejectRuleCycles(db);
                if (file) this.recordDraftAsset(db, ids, file);
                markChange(db, ids, !state || state[1] === "create" ? "create" : "update");
            }, () => { mayBePublished = true; });
        } catch (error) {
            if (file && !mayBePublished) await this.storage.remove(file.path).catch(() => {});
            throw error;
        }
    }

    private async removeOperation(id: string, expectedRevision?: string, visibleOnly = false): Promise<void> {
        const ids = splitId(id);
        await this.database.write(db => {
            const state = entityState(db, ids);
            if (visibleOnly && !rows(db, "SELECT 1 FROM catalog_entities WHERE pack_id = ? AND local_id = ?", ids).length) {
                throw new Error("Карточка недоступна в текущем каталоге.");
            }
            if (!state || state[1] === "delete") throw new Error("Сущность недоступна.");
            checkRevision(state, expectedRevision);
            rejectUses(blockers(db, ...ids));
            db.run("UPDATE entities SET revision = ? WHERE pack_id = ? AND local_id = ?", [randomUUID(), ...ids]);
            markChange(db, ids, "delete", state[1]);
        });
    }

    private async undoDeleteOperation(id: string): Promise<void> {
        const ids = splitId(id);
        await this.database.write(db => {
            const state = entityState(db, ids);
            if (state?.[1] !== "delete") throw new Error("Сущность не ожидает удаления.");
            db.run("UPDATE entities SET revision = ? WHERE pack_id = ? AND local_id = ?", [randomUUID(), ...ids]);
            if (state[2]) {
                markChange(db, ids, String(state[2]));
            } else {
                db.run("DELETE FROM entity_changes WHERE pack_id = ? AND local_id = ?", ids);
                db.run("UPDATE packs SET draft_generation = draft_generation + 1 WHERE pack_id = ?", [ids[0]]);
            }
        });
    }

    private saveOperation(packId: string, operationId: string): Promise<{ version: number; path: string }> {
        packIdSchema.parse(packId);
        if (!operationId.trim()) throw new Error("Укажите ID операции сохранения.");
        const pending = this.saves.get(packId);
        const saved = (pending ?? Promise.resolve()).catch(() => {}).then(() => this.publish(packId, operationId));
        this.saves.set(packId, saved);
        const clear = () => {
            if (this.saves.get(packId) === saved) this.saves.delete(packId);
        };
        void saved.then(clear, clear);
        return saved;
    }

    private async exportPackOperation(packId: string): Promise<Uint8Array> {
        const published = this.database.read(db => installedPack(db, packId));
        if (!published?.version) throw new Error("Сначала сохраните пакет.");
        return this.checkedFile(published.path, published.digest);
    }

    private async assetOperation(id: string): Promise<Uint8Array> {
        const ids = splitId(id);
        const { entity, draft, published } = this.database.read(db => ({
            entity: this.get(id)?.entity, draft: draftAsset(db, ids), published: installedPack(db, ids[0]),
        }));
        if (entity?.kind !== "asset" || !published) throw new Error("Вложение недоступно.");
        if (draft) return this.checkedFile(draft.path, draft.digest, draft.length);
        const reader = await openPack(byteArraySource(await this.checkedFile(published.path, published.digest)));
        return assetBytes(reader, ids[1], entity.data.byteLength);
    }

    private async publish(packId: string, operationId: string): Promise<PublishedPack> {
        const prior = this.database.read(db => receipt(db, packId, operationId));
        if (prior) return prior;
        const prepared = this.database.read(db => {
            const installed = installedPack(db, packId);
            if (!installed) throw new Error("Пакет не установлен.");
            rejectRuleCycles(db);
            rejectUses(blockers(db, packId));
            if (installed.version && !rows(db, "SELECT 1 FROM entity_changes WHERE pack_id = ? LIMIT 1", [packId]).length) {
                return { installed };
            }

            const entities = readPackEntities(db, packId);
            const drafts = new Map<string, AssetFile>();
            for (const entity of entities) {
                if (entity.kind !== "asset") continue;
                const ids = splitId(entity.entityId);
                const file = draftAsset(db, ids);
                if (file) drafts.set(ids[1], file);
            }
            const dependencies = rows(db, "SELECT dependency_id FROM pack_dependencies WHERE pack_id = ? ORDER BY dependency_id", [packId])
                .map(([id]) => installed.manifest.dependencies.find(item => item.packId === id) ?? { packId: String(id) });
            const manifest = { ...installed.manifest, version: installed.version + 1, dependencies };
            return { installed, manifest, entities, drafts };
        });

        if (!prepared.manifest) {
            await this.checkedFile(prepared.installed.path, prepared.installed.digest);
            return this.database.write(db => {
                const previous = receipt(db, packId, operationId);
                if (previous) return previous;
                const current = installedPack(db, packId);
                if (!current || current.generation !== prepared.installed.generation || current.path !== prepared.installed.path) {
                    throw new StalePublication();
                }
                remember(db, packId, operationId, current);
                return current;
            });
        }

        const { installed, manifest, entities, drafts } = prepared;
        const assets = new Map<string, PackSource>();
        let oldReader: PackReader | undefined;
        for (const entity of entities) {
            if (entity.kind !== "asset") continue;
            const [, localId] = splitId(entity.entityId);
            const draft = drafts.get(localId);
            if (draft) {
                assets.set(localId, byteArraySource(await this.checkedFile(draft.path, draft.digest, draft.length)));
            } else {
                oldReader ??= await openPack(byteArraySource(await this.checkedFile(installed.path, installed.digest)));
                assets.set(localId, byteArraySource(await assetBytes(oldReader, localId, entity.data.byteLength)));
            }
        }

        const blocks: Uint8Array[] = [];
        let length = 0;
        await writePack({ manifest, entities, assets }, { async write(bytes) {
            blocks.push(bytes);
            length += bytes.byteLength;
        } });
        const bytes = combine(blocks, length);
        const result = {
            version: manifest.version, path: `packs/${packId}/${manifest.version}-${randomUUID()}.dndpack`, digest: sha256(bytes),
        };
        await this.writeArtifact(result.path, bytes);
        const checked = await openPack(byteArraySource(await this.checkedFile(result.path, result.digest)));
        await checked.verifyAssets();

        try {
            return await this.database.write(db => {
                // The storage owner keeps the writer queue through durable publication.
                rejectUses(blockers(db, packId));
                const current = installedPack(db, packId);
                if (!current || current.generation !== installed.generation || current.digest !== installed.digest || current.path !== installed.path) {
                    throw new StalePublication();
                }
                db.run(`UPDATE packs SET published_version = ?, published_manifest_json = ?, snapshot_path = ?,
                    snapshot_sha256 = ?, last_publish_operation_id = ? WHERE pack_id = ?`,
                [result.version, JSON.stringify(manifest), result.path, result.digest, operationId, packId]);
                db.run(`DELETE FROM entities WHERE pack_id = ? AND local_id IN
                    (SELECT local_id FROM entity_changes WHERE pack_id = ? AND change_kind = 'delete')`, [packId, packId]);
                db.run("DELETE FROM draft_assets WHERE pack_id = ?", [packId]);
                db.run("DELETE FROM entity_changes WHERE pack_id = ?", [packId]);
                remember(db, packId, operationId, result);
                return result;
            });
        } catch (error) {
            if (error instanceof PackDeletionConflict || error instanceof StalePublication) {
                await this.storage.remove(result.path).catch(() => {});
            }
            throw error;
        }
    }

    private async pinAsset(packId: string, entity: PackEntity, bytes: Uint8Array): Promise<AssetFile> {
        if (entity.kind !== "asset" || bytes.byteLength !== entity.data.byteLength || bytes.byteLength > packLimits.assetBytes) {
            throw new Error("Размер байтов вложения не совпадает с метаданными или превышает предел пакета.");
        }
        const copy = Uint8Array.from(bytes);
        const file = { path: `draft-assets/${packId}/${randomUUID()}.bin`, digest: sha256(copy), length: copy.byteLength };
        try {
            await this.writeArtifact(file.path, copy);
            await this.checkedFile(file.path, file.digest, file.length);
            return file;
        } catch (error) {
            await this.storage.remove(file.path).catch(() => {});
            throw error;
        }
    }

    private recordDraftAsset(db: Database, ids: [string, string], file: AssetFile): void {
        db.run(`INSERT INTO draft_assets (pack_id, local_id, blob_path, byte_length, sha256) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (pack_id, local_id) DO UPDATE SET
            blob_path = excluded.blob_path, byte_length = excluded.byte_length, sha256 = excluded.sha256`, [...ids, file.path, file.length, file.digest]);
    }

    private async checkedFile(path: string, digest: string, length?: number): Promise<Uint8Array> {
        const bytes = await this.storage.read(path);
        if (!bytes || (length !== undefined && bytes.byteLength !== length) || sha256(bytes) !== digest) {
            throw new PackFileUnavailable(path);
        }
        return bytes;
    }

    private async writeArtifact(path: string, bytes: Uint8Array): Promise<void> {
        try {
            await this.storage.write(path, bytes);
        } catch (error) {
            if (!this.storage.confirm) throw error;
            await this.checkedFile(path, sha256(bytes));
            await this.storage.confirm(path);
        }
    }
}
