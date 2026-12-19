import { describe, expect, it, vi } from "vitest";
import { LegacyIdentityMap } from "src/data/content/LegacyIdentityMap";

const path = ".obsidian/plugins/dnd-dm-tools/entity-identities.json";

function fixture() {
	const files = new Map<string, string>();
	const read = async (filePath: string) => {
		const data = files.get(filePath);
		if (data === undefined) throw new Error("Missing file");
		return data;
	};
	const adapter = {
		exists: async (filePath: string) => files.has(filePath),
		read,
		write: vi.fn(async (filePath: string, data: string) => { files.set(filePath, data); }),
		process: vi.fn(async (filePath: string, update: (data: string) => string) => {
			const data = update(await read(filePath));
			files.set(filePath, data);
			return data;
		}),
		rename: vi.fn(async (source: string, target: string) => {
			if (files.has(target)) throw new Error("File already exists");
			files.set(target, await read(source));
			files.delete(source);
		}),
		remove: async (filePath: string) => { files.delete(filePath); },
	};
	return { adapter, files, open: () => new LegacyIdentityMap(adapter, path) };
}

describe("legacy identity sidecar", () => {
	it("assigns one opaque ID to concurrent reads and reuses it after reopening", async () => {
		const { adapter, files, open } = fixture();
		expect(files.size).toBe(0);
		const [first, repeated, otherKind] = await Promise.all([
			open().getOrCreate("spell", "/spells/legacy"),
			open().getOrCreate("spell", "/spells/legacy"),
			open().getOrCreate("feat", "/spells/legacy"),
		]);
		expect(repeated).toEqual(first);
		expect(otherKind.entityId).not.toBe(first.entityId);
		expect(first.entityId).toMatch(/^[0-9a-f-]{36}$/);
		await expect(open().getOrCreate("spell", "/spells/legacy")).resolves.toEqual(first);
		expect(adapter.rename).toHaveBeenCalledOnce();
		expect(adapter.process).toHaveBeenCalledOnce();
		expect([...files.keys()]).toEqual([path]);
	});

	it("cleans up a failed initial write and can retry without returning an unsaved ID", async () => {
		const { adapter, files, open } = fixture();
		const map = open();
		adapter.rename.mockRejectedValueOnce(new Error("Rename failed"));
		await expect(map.getOrCreate("spell", "/spells/legacy")).rejects.toThrow("Rename failed");
		expect(files.size).toBe(0);
		const saved = await map.getOrCreate("spell", "/spells/legacy");
		await expect(open().getOrCreate("spell", "/spells/legacy")).resolves.toEqual(saved);
	});

	it("keeps confirmed IDs when a subsequent update fails", async () => {
		const { adapter, files, open } = fixture();
		const map = open();
		const saved = await map.getOrCreate("spell", "/spells/legacy");
		const before = files.get(path);
		adapter.process.mockRejectedValueOnce(new Error("Disk full"));
		await expect(map.getOrCreate("spell", "/spells/new")).rejects.toThrow("Disk full");
		expect(files.get(path)).toBe(before);
		await expect(open().getOrCreate("spell", "/spells/legacy")).resolves.toEqual(saved);
		const added = await map.getOrCreate("spell", "/spells/new");
		expect(added.entityId).not.toBe(saved.entityId);
	});

	it("preserves an unreadable registry instead of assigning replacement IDs", async () => {
		const { adapter, files, open } = fixture();
		files.set(path, "invalid JSON");
		await expect(open().getOrCreate("spell", "/spells/legacy")).rejects.toThrow();
		expect(files.get(path)).toBe("invalid JSON");
		expect(adapter.write).not.toHaveBeenCalled();
		expect(adapter.process).not.toHaveBeenCalled();
	});
});
