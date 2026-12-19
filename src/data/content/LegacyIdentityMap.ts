import type { DataAdapter } from "obsidian";
import { z } from "zod/v4";
import { contentEntityKindSchema, contentIdSchema, type ContentEntityKind } from "src/domain/content/ContentIdentity";

const legacyUrlSchema = z.string().min(1);
const entrySchema = z.strictObject({
	kind: contentEntityKindSchema,
	legacyUrl: legacyUrlSchema,
	entityId: contentIdSchema,
	canonicalId: contentIdSchema,
});
const registrySchema = z.strictObject({
	version: z.literal(1),
	entries: z.array(entrySchema),
}).refine(({ entries }) => {
	const keys = new Set(entries.map(({ kind, legacyUrl }) => JSON.stringify([kind, legacyUrl])));
	const ids = new Set(entries.map(({ entityId }) => entityId));
	return keys.size === entries.length && ids.size === entries.length;
}, "В таблице идентификаторов есть дубликаты.");

type LegacyIdentity = Pick<z.infer<typeof entrySchema>, "entityId" | "canonicalId">;
type RegistryEntry = z.infer<typeof entrySchema>;
type IdentityFileAdapter = Pick<DataAdapter, "exists" | "read" | "write" | "process" | "rename" | "remove">;

// Share the queue when a reader is recreated while a previous write is still pending.
const pendingWrites = new WeakMap<IdentityFileAdapter, Promise<void>>();

export class LegacyIdentityMap {
	constructor(private readonly adapter: IdentityFileAdapter, private readonly path: string) {}

	getOrCreate(kind: ContentEntityKind, legacyUrl: string): Promise<LegacyIdentity> {
		const operation = (pendingWrites.get(this.adapter) ?? Promise.resolve())
			.then(() => this.readOrCreate(kind, legacyUrl));
		pendingWrites.set(this.adapter, operation.then(() => undefined, () => undefined));
		return operation;
	}

	private async readOrCreate(kind: ContentEntityKind, legacyUrl: string): Promise<LegacyIdentity> {
		contentEntityKindSchema.parse(kind);
		legacyUrlSchema.parse(legacyUrl);
		const findEntry = (registry: z.infer<typeof registrySchema>) =>
			registry.entries.find((entry) => entry.kind === kind && entry.legacyUrl === legacyUrl);
		let entry: RegistryEntry | undefined;
		if (await this.adapter.exists(this.path)) {
			entry = findEntry(registrySchema.parse(JSON.parse(await this.adapter.read(this.path))));
			if (!entry) {
				const written = await this.adapter.process(this.path, (data) => {
					const registry = registrySchema.parse(JSON.parse(data));
					if (findEntry(registry)) return data;
					registry.entries.push(this.createEntry(kind, legacyUrl));
					return JSON.stringify(registrySchema.parse(registry));
				});
				entry = findEntry(registrySchema.parse(JSON.parse(written)));
			}
		} else {
			entry = this.createEntry(kind, legacyUrl);
			const temporaryPath = `${this.path}.${crypto.randomUUID()}.tmp`;
			try {
				await this.adapter.write(temporaryPath, JSON.stringify({ version: 1, entries: [entry] }));
				await this.adapter.rename(temporaryPath, this.path);
			} finally {
				await this.adapter.remove(temporaryPath).catch(() => undefined);
			}
		}
		if (!entry) throw new Error("Не удалось сохранить идентификатор сущности.");
		return { entityId: entry.entityId, canonicalId: entry.canonicalId };
	}

	private createEntry(kind: ContentEntityKind, legacyUrl: string): RegistryEntry {
		return { kind, legacyUrl, entityId: crypto.randomUUID(), canonicalId: crypto.randomUUID() };
	}
}
