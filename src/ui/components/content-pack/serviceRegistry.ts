import type { Plugin } from "obsidian";
import type { ContentPackService } from "../../../data/content-pack/service";

const services = new WeakMap<Plugin, () => Promise<ContentPackService>>();

export function getContentPackService(plugin: Plugin): Promise<ContentPackService> {
    const getService = services.get(plugin);
    return getService ? getService() : Promise.reject(new Error("Сервис пакетов ещё не готов."));
}

export function registerContentPackService(plugin: Plugin, getService: () => Promise<ContentPackService>): void {
    services.set(plugin, getService);
}

export function unregisterContentPackService(plugin: Plugin): void {
    services.delete(plugin);
}
