import currentSchema from "../../../docs/v2/schemas/database-v2.sql?raw";
import { migrateArtifactSchema } from './artifactMigration';
import { migrateRaceSchema } from './raceMigration';
import type { Database, SqlJsStatic } from 'sql.js';
import { sha256, type PackStorage } from './storage';
import { migrateMonsterSchema } from './monsterMigration';
import { migrateBackgroundSchema } from './backgroundMigration';
import { migrateClassSchema } from './classMigration';

interface Generation {
    number: number;
    path: string;
    byteLength: number;
    sha256: string;
}

const writers = new Set<string>();
const storageWriters = new WeakSet<PackStorage>();
const generationPattern = /^database\.(\d+)\.(\d+)\.([a-f0-9]{64})\.sqlite$/;

function setForeignKeys(database: Database) {
    database.run('PRAGMA foreign_keys = ON');
}

function exportDatabase(database: Database): Uint8Array {
    const bytes = database.export();
    setForeignKeys(database);
    return bytes;
}

function readGeneration(path: string): Generation | undefined {
    const match = generationPattern.exec(path);
    if (!match) return undefined;
    const number = Number(match[1]);
    const byteLength = Number(match[2]);
    if (!Number.isSafeInteger(number) || number <= 0 || !Number.isSafeInteger(byteLength) || byteLength <= 0) return undefined;
    return { path, number, byteLength, sha256: match[3] };
}

function matches(generation: Generation, bytes: Uint8Array | undefined): bytes is Uint8Array {
    return bytes?.byteLength === generation.byteLength && sha256(bytes) === generation.sha256;
}

function acquireWriter(storage: PackStorage): () => void {
    const key = storage.writerKey;
    if (storageWriters.has(storage) || (key && writers.has(key))) {
        throw new Error('The SQLite v2 storage already has a writer');
    }
    storageWriters.add(storage);
    if (key) writers.add(key);
    return () => {
        storageWriters.delete(storage);
        if (key) writers.delete(key);
    };
}

export class V2Database {
    private readonly listeners = new Set<() => void>();
    private queue: Promise<void> = Promise.resolve();
    private closing?: Promise<void>;
    private unavailable = false;

    private constructor(
        private readonly SQL: SqlJsStatic,
        private readonly storage: PackStorage,
        private readonly releaseWriter: () => void,
        private live: Database,
        private liveBytes: Uint8Array,
        private current: Generation | undefined,
        private generationNumber: number,
    ) {}

    static async open(SQL: SqlJsStatic, storage: PackStorage, schema: string): Promise<V2Database> {
        const releaseWriter = acquireWriter(storage);
        let database: Database | undefined;
        try {
            const generations = (await storage.list('')).map(readGeneration)
                .filter((generation): generation is Generation => generation !== undefined)
                .sort((a, b) => b.number - a.number);
            for (const generation of generations) {
                const bytes = await storage.read(generation.path);
                if (!matches(generation, bytes)) continue;

                let intact = false;
                try {
                    database = new SQL.Database(bytes);
                    setForeignKeys(database);
                    intact = database.exec('PRAGMA quick_check')[0]?.values[0]?.[0] === 'ok';
                } catch {
                    // An unreadable SQLite image cannot be selected even if its file matches the filename.
                }
                if (intact && database) {
                    database.run('PRAGMA query_only = ON');
                    const store = new V2Database(SQL, storage, releaseWriter, database, bytes, generation, generations[0].number);
                    try {
                        await store.migrate();
                        return store;
                    } catch (error) {
                        database = store.live;
                        throw error;
                    }
                }
                database?.close();
                database = undefined;
            }
            if (generations.length) throw new Error('No intact SQLite v2 generation is available');

            database = new SQL.Database();
            database.run(schema);
            setForeignKeys(database);
            const bytes = exportDatabase(database);
            const store = new V2Database(SQL, storage, releaseWriter, database, bytes, undefined, 0);
            await store.persist(database, bytes);
            return store;
        } catch (error) {
            database?.close();
            releaseWriter();
            throw error;
        }
    }

    read<T>(reader: (database: Database) => T): T {
        if (this.closing) throw new Error('SQLite v2 storage is closing');
        return reader(this.live);
    }

    private async migrate(): Promise<void> {
        const version = Number(this.read(database => database.exec('PRAGMA user_version')[0]?.values[0]?.[0]));
        if (version === 3) return;
        if (version !== 1 && version !== 2) throw new Error(`Unsupported SQLite v2 schema version: ${version}`);
        await this.write(database => {
            if (version === 1) this.migrateCatalog(database);
            const campaignMigration = currentSchema.split('-- campaign-v3-extensions-begin')[1];
            database.run(campaignMigration);
        });
    }

    private migrateCatalog(database: Database): void {
        database.run('ALTER TABLE feats ADD COLUMN homebrew INTEGER CHECK (homebrew IN (0,1))');
        database.run('ALTER TABLE equipment ADD COLUMN homebrew INTEGER CHECK (homebrew IN (0,1))');
        database.run('ALTER TABLE weapons ADD COLUMN weapon_type_order INTEGER');
        database.run('ALTER TABLE weapons ADD COLUMN homebrew INTEGER CHECK (homebrew IN (0,1))');
        database.run('ALTER TABLE weapon_properties ADD COLUMN distance TEXT');
        database.run('ALTER TABLE armor ADD COLUMN armor_type_order INTEGER');
        database.run('ALTER TABLE rule_groups ADD COLUMN group_text TEXT');
        database.run('ALTER TABLE rule_groups ADD COLUMN icon TEXT');
        database.run('ALTER TABLE rules ADD COLUMN group_text TEXT');
        database.run('ALTER TABLE conditions ADD COLUMN group_text TEXT');
        database.run('ALTER TABLE conditions ADD COLUMN icon TEXT');
        database.run('ALTER TABLE equipment_categories RENAME TO equipment_categories_v1');
        database.run(`CREATE TABLE equipment_categories (
            pack_id TEXT NOT NULL, local_id TEXT NOT NULL, position INTEGER NOT NULL, category TEXT NOT NULL,
            PRIMARY KEY (pack_id, local_id, position),
            FOREIGN KEY (pack_id, local_id) REFERENCES equipment (pack_id, local_id) ON DELETE CASCADE
        )`);
        database.run(`INSERT INTO equipment_categories (pack_id, local_id, position, category)
            SELECT pack_id, local_id, row_number() OVER (PARTITION BY pack_id, local_id ORDER BY rowid) - 1, category
            FROM equipment_categories_v1`);
        database.run('DROP TABLE equipment_categories_v1');
        database.run('CREATE INDEX equipment_categories_by_name ON equipment_categories (category, pack_id, local_id)');
        migrateArtifactSchema(database);
        migrateRaceSchema(database);
        migrateMonsterSchema(database);
        migrateBackgroundSchema(database);
        migrateClassSchema(database);
        database.run('PRAGMA user_version = 2');
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    write<T>(writer: (database: Database) => T | Promise<T>, onPossiblePublication?: () => void): Promise<T> {
        if (this.closing) return Promise.reject(new Error('SQLite v2 storage is closing'));
        const operation = this.queue.then(async () => {
            if (this.unavailable) throw new Error('SQLite v2 publication is unresolved. Reopen the storage before writing.');
            const candidate = new this.SQL.Database(this.liveBytes);
            try {
                setForeignKeys(candidate);
                candidate.run('BEGIN');
                const result = await writer(candidate);
                candidate.run('COMMIT');
                const bytes = exportDatabase(candidate);
                await this.persist(candidate, bytes, onPossiblePublication);
                for (const listener of this.listeners) {
                    try { listener(); } catch (error) { console.error(error); }
                }
                return result;
            } finally {
                if (candidate !== this.live) candidate.close();
            }
        });
        this.queue = operation.then(() => undefined, () => undefined);
        return operation;
    }

    close(): Promise<void> {
        this.closing ??= this.queue.finally(() => {
            try {
                this.live.close();
            } finally {
                this.releaseWriter();
            }
        });
        return this.closing;
    }

    private async persist(candidate: Database, bytes: Uint8Array, onPossiblePublication?: () => void): Promise<void> {
        const number = ++this.generationNumber;
        const digest = sha256(bytes);
        const generation = {
            path: `database.${number}.${bytes.byteLength}.${digest}.sqlite`,
            number,
            byteLength: bytes.byteLength,
            sha256: digest,
        };
        let writeError: unknown;
        let writeInterrupted = false;
        try {
            await this.storage.write(generation.path, bytes);
        } catch (error) {
            writeInterrupted = true;
            writeError = error;
        }

        let written: Uint8Array | undefined;
        try {
            written = await this.storage.read(generation.path);
        } catch {
            // The file may already have been installed. Prevent a second
            // write based on a state that we can no longer verify.
            onPossiblePublication?.();
            this.unavailable = true;
            throw new Error('Could not determine which SQLite v2 generation was published');
        }
        if (!matches(generation, written)) {
            if (writeInterrupted) throw writeError;
            throw new Error('SQLite v2 snapshot failed readback verification');
        }

        onPossiblePublication?.();
        const previous = this.current;
        if (writeInterrupted) {
            try {
                await this.storage.confirm?.(generation.path);
            } catch (error) {
                // Keep reads consistent with the file recovery would select,
                // but do not confirm this operation or permit further writes.
                this.select(candidate, bytes, generation);
                this.unavailable = true;
                throw error;
            }
        }
        this.select(candidate, bytes, generation);

        // Keep the prior confirmed generation. Cleanup cannot affect the
        // result and ignores paths that belong to packages or attachments.
        if (previous) {
            try {
                const paths = await this.storage.list('');
                await Promise.all(paths.map(async path => {
                    const obsolete = readGeneration(path);
                    if (obsolete && obsolete.number < previous.number) await this.storage.remove(path);
                }));
            } catch {
                // Startup skips incomplete generations, including after cleanup failure.
            }
        }
    }

    private select(candidate: Database, bytes: Uint8Array, generation: Generation) {
        candidate.run('PRAGMA query_only = ON');
        if (this.live !== candidate) this.live.close();
        this.live = candidate;
        this.liveBytes = bytes;
        this.current = generation;
    }
}
