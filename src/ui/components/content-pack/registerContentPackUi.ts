import { Notice, type Plugin } from "obsidian";
import initSqlJs from "sql.js";
import schema from "../../../../docs/v2/schemas/database-v2.sql?raw";
import { V2Database } from "../../../data/content-pack/database";
import { ContentPackService } from "../../../data/content-pack/service";
import { createPackStorage } from "../../../data/content-pack/storage";
import { ContentPackModal } from "./ContentPackModal";

const services = new WeakMap<Plugin, () => Promise<ContentPackService>>();

export function getContentPackService(plugin: Plugin): Promise<ContentPackService> {
    const getService = services.get(plugin);
    return getService ? getService() : Promise.reject(new Error("Сервис пакетов ещё не готов."));
}

export function registerContentPackUi(plugin: Plugin): () => void {
    let ready: Promise<{ database: V2Database; service: ContentPackService }> | undefined;
    let modal: ContentPackModal | undefined;
    let closed = false;

    async function initialize() {
        const pluginDir = [plugin.app.vault.configDir, "plugins", plugin.manifest.id].join("/");
        const wasmBinary = await plugin.app.vault.adapter.readBinary(`${pluginDir}/sql-wasm.wasm`);
        const SQL = await initSqlJs({ wasmBinary });
        const storage = createPackStorage(plugin.app, pluginDir);
        const database = await V2Database.open(SQL, storage, schema);
        const service = new ContentPackService(database, storage);
        await service.cleanupDeletedPacks().catch(console.error);
        return { database, service };
    }

    function getService(): Promise<ContentPackService> {
        ready ??= initialize().catch(error => { ready = undefined; throw error; });
        return ready.then(({ service }) => service);
    }
    services.set(plugin, getService);

    plugin.addCommand({
        id: "open-pack-catalog",
        name: "Открыть каталог пакетов 2.0",
        callback: () => {
            void getService().then(service => {
                if (closed || modal) return;
                modal = new ContentPackModal(plugin.app, service, () => { modal = undefined; });
                modal.open();
            }, (error: unknown) => {
                ready = undefined;
                if (!closed) new Notice(error instanceof Error ? error.message : String(error));
            });
        },
    });

    return () => {
        closed = true;
        services.delete(plugin);
        modal?.close();
        void ready?.then(async ({ database, service }) => {
            await service.close();
            await database.close();
        }, () => undefined).catch(console.error);
    };
}
