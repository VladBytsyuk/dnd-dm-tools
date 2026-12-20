import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { FileSystemAdapter, type App, type DataAdapter } from 'obsidian';

export interface PackStorage {
    read(path: string): Promise<Uint8Array | undefined>;
    write(path: string, bytes: Uint8Array): Promise<void>;
    remove(path: string): Promise<void>;
    /** Lists files as paths relative to the storage root. */
    list(path: string): Promise<string[]>;
    /** Retry the durability barrier when a previous write had an uncertain result. */
    confirm?(path: string): Promise<void>;
    /** Identifies an Obsidian profile within this process. */
    readonly writerKey?: string;
}

const vaultWriterIds = new WeakMap<DataAdapter, string>();

export function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

function validPath(path: string): string {
    if (path && path.split('/').some(segment => !segment || segment === '.' || segment === '..' || /[:\\\0]/.test(segment))) {
        throw new Error(`Invalid v2 storage path: ${path}`);
    }
    return path;
}

function isMissing(error: unknown): boolean {
    return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

async function syncDirectory(path: string): Promise<void> {
    try {
        const directory = await fs.open(path, 'r');
        try {
            await directory.sync();
        } finally {
            await directory.close();
        }
    } catch (error) {
        // Windows does not expose a flushable directory handle through Node fs.
        const code = (error as NodeJS.ErrnoException | undefined)?.code;
        if (process.platform !== 'win32' || !['EISDIR', 'EINVAL', 'EBADF', 'EPERM', 'EACCES', 'ENOTSUP'].includes(code ?? '')) {
            throw error;
        }
    }
}

function desktopStorage(adapter: FileSystemAdapter, pluginDir: string): PackStorage {
    const pluginRoot = resolve(adapter.getBasePath(), pluginDir);
    const root = resolve(pluginRoot, 'v2');
    const absolute = (path: string) => resolve(root, validPath(path));

    async function confirm(path: string) {
        if (!path) throw new Error('Missing v2 file path');
        // Flush new directory entries as well as the entry for the file.
        let directory = dirname(absolute(path));
        while (directory !== pluginRoot) {
            await syncDirectory(directory);
            directory = dirname(directory);
        }
        await syncDirectory(pluginRoot);
    }

    return {
        writerKey: process.platform === 'win32' ? root.toLowerCase() : root,
        confirm,
        async read(path) {
            try {
                return await fs.readFile(absolute(path));
            } catch (error) {
                if (isMissing(error)) return undefined;
                throw error;
            }
        },
        async write(path, bytes) {
            if (!path) throw new Error('Missing v2 file path');
            const target = absolute(path);
            await fs.mkdir(dirname(target), { recursive: true });
            const temporary = `${target}.${randomUUID()}.tmp`;
            try {
                const file = await fs.open(temporary, 'wx', 0o600);
                try {
                    await file.writeFile(bytes);
                    await file.sync();
                } finally {
                    await file.close();
                }
                // Artifact paths are assigned once by the single writer. The
                // old database and package generations have different paths.
                await fs.rename(temporary, target);
                await confirm(path);
            } finally {
                await fs.unlink(temporary).catch(() => undefined);
            }
        },
        async remove(path) {
            try {
                await fs.unlink(absolute(path));
            } catch (error) {
                if (!isMissing(error)) throw error;
            }
        },
        async list(path) {
            try {
                const entries = await fs.readdir(absolute(path), { withFileTypes: true });
                return entries.filter(entry => entry.isFile()).map(entry => path ? `${path}/${entry.name}` : entry.name);
            } catch (error) {
                if (isMissing(error)) return [];
                throw error;
            }
        },
    };
}

function vaultStorage(adapter: DataAdapter, pluginDir: string): PackStorage {
    const prefix = `${pluginDir}/v2`;
    const absolute = (path: string) => path ? `${prefix}/${validPath(path)}` : prefix;
    let writerId = vaultWriterIds.get(adapter);
    if (!writerId) {
        writerId = randomUUID();
        vaultWriterIds.set(adapter, writerId);
    }
    async function ensureDirectories(path: string) {
        let folder = prefix;
        for (const segment of ['', ...path.split('/').slice(0, -1)]) {
            if (segment) folder += `/${segment}`;
            if (await adapter.exists(folder)) continue;
            try {
                await adapter.mkdir(folder);
            } catch (error) {
                if (!await adapter.exists(folder)) throw error;
            }
        }
    }
    return {
        writerKey: `${writerId}/${prefix}`,
        async read(path) {
            const file = absolute(path);
            if (!await adapter.exists(file)) return undefined;
            return new Uint8Array(await adapter.readBinary(file));
        },
        async write(path, bytes) {
            if (!path) throw new Error('Missing v2 file path');
            const file = absolute(path);
            await ensureDirectories(path);
            const buffer = new Uint8Array(bytes).buffer;
            await adapter.writeBinary(file, buffer);
            const written = new Uint8Array(await adapter.readBinary(file));
            if (written.byteLength !== bytes.byteLength || sha256(written) !== sha256(bytes)) {
                throw new Error(`Failed to verify v2 artifact: ${path}`);
            }
        },
        async remove(path) {
            const file = absolute(path);
            if (await adapter.exists(file)) await adapter.remove(file);
        },
        async list(path) {
            const folder = absolute(path);
            if (!await adapter.exists(folder)) return [];
            const { files } = await adapter.list(folder);
            return files.filter(file => file.startsWith(`${prefix}/`)).map(file => file.slice(prefix.length + 1));
        },
    };
}

export function createPackStorage(app: App, pluginDir: string): PackStorage {
    const adapter = app.vault.adapter;
    return typeof FileSystemAdapter !== 'undefined' && adapter instanceof FileSystemAdapter
        ? desktopStorage(adapter, pluginDir)
        : vaultStorage(adapter, pluginDir);
}
