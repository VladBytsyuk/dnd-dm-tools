import { Setting } from "obsidian";
import type { ContentPackService } from "../../data/content-pack/service";
import { PackDeletionConflict } from "../../data/content-pack/service";
import type { PackManifest } from "../../domain/content-pack";

export class PackSettings {
    private busy = false;
    private message = "";
    private conflicts?: PackDeletionConflict;
    private preview?: { bytes: Uint8Array; manifest: PackManifest };
    private confirmation?: { packId: string; action: "replace" | "delete" };
    private unsubscribe: () => void;
    private disposed = false;
    private readonly saveIds = new Map<string, string>();
    private createOpen = false;
    private newPackId = "";
    private newPackTitle = "";
    private newPackRuleset: PackManifest["ruleset"];

    constructor(private readonly host: HTMLElement, private readonly service: ContentPackService) {
        this.newPackRuleset = service.catalogRuleset();
        this.unsubscribe = service.subscribe(() => this.render());
        this.render();
    }

    dispose(): void { this.disposed = true; this.unsubscribe(); }

    private async save(packId: string): Promise<void> {
        const operationId = this.saveIds.get(packId) ?? crypto.randomUUID();
        this.saveIds.set(packId, operationId);
        await this.service.save(packId, operationId);
        this.saveIds.delete(packId);
    }

    private async run(action: () => Promise<void | string>): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.message = "Операция выполняется…";
        this.conflicts = undefined;
        this.render();
        try { this.message = await action() || "Операция завершена."; }
        catch (error) {
            this.message = error instanceof PackDeletionConflict ? "Удаление заблокировано входящими ссылками." : error instanceof Error ? error.message : String(error);
            if (error instanceof PackDeletionConflict) this.conflicts = error;
        } finally { this.busy = false; this.render(); }
    }

    private dependencyLines(manifest: PackManifest, packs: ReturnType<ContentPackService["packs"]>): string[] {
        const lines: string[] = [];
        const visit = (dependency: PackManifest["dependencies"][number], ruleset: PackManifest["ruleset"], path: Set<string>, depth: number) => {
            const found = packs.find(pack => pack.manifest.packId === dependency.packId);
            const status = !found ? "не установлен" : found.manifest.ruleset !== ruleset ? "другая редакция"
                : found.enabled ? "активен" : "отключён";
            lines.push(`${"— ".repeat(depth)}${dependency.title ?? dependency.packId} (${dependency.packId}): ${status}`);
            if (!found || path.has(dependency.packId) || found.manifest.ruleset !== ruleset) return;
            const next = new Set(path).add(dependency.packId);
            for (const child of found.manifest.dependencies) visit(child, ruleset, next, depth + 1);
        };
        for (const dependency of manifest.dependencies) visit(dependency, manifest.ruleset, new Set([manifest.packId]), 0);
        return lines;
    }

    private render(): void {
        if (this.disposed) return;
        const host = this.host;
        host.empty();
        host.createEl("h2", { text: "Пакеты данных" });
        new Setting(host).setName("Редакция каталога").addDropdown(dropdown => dropdown
            .addOptions({ "2014": "2014", "2024": "2024" }).setValue(this.service.catalogRuleset())
            .setDisabled(this.busy).onChange(value => {
                if (value === "2014" || value === "2024") void this.run(() => this.service.setCatalog(value));
            }));
        const create = host.createEl("details");
        create.open = this.createOpen;
        create.addEventListener("toggle", () => { this.createOpen = create.open; });
        create.createEl("summary", { text: "Создать пакет" });
        new Setting(create).setName("ID пакета").addText(text => text.setPlaceholder("my-pack").setValue(this.newPackId)
            .setDisabled(this.busy).onChange(value => { this.newPackId = value.trim(); }));
        new Setting(create).setName("Название").addText(text => text.setValue(this.newPackTitle).setDisabled(this.busy)
            .onChange(value => { this.newPackTitle = value.trim(); }));
        new Setting(create).setName("Редакция").addDropdown(dropdown => dropdown.addOptions({ "2014": "2014", "2024": "2024" })
            .setValue(this.newPackRuleset).setDisabled(this.busy).onChange(value => {
                if (value === "2014" || value === "2024") this.newPackRuleset = value;
            }));
        new Setting(create).addButton(button => button.setButtonText("Создать").setDisabled(this.busy).onClick(() => this.run(async () => {
            await this.service.createPack({ format: "dnd-dm-tools-pack", formatVersion: 1, packId: this.newPackId,
                title: this.newPackTitle, ruleset: this.newPackRuleset, version: 1, dependencies: [] });
            this.newPackId = ""; this.newPackTitle = ""; this.createOpen = false;
        })));
        const input = host.createEl("input", { type: "file", attr: { accept: ".dndpack", "aria-label": "Файл пакета" } });
        input.hidden = true;
        input.addEventListener("change", () => {
            const file = input.files?.[0];
            if (file) void this.run(async () => {
                this.preview = undefined;
                this.confirmation = undefined;
                const bytes = new Uint8Array(await file.arrayBuffer());
                this.preview = { bytes, manifest: await this.service.inspectPack(bytes) };
            });
        });
        new Setting(host).setName("Импорт пакета").addButton(button => button.setButtonText("Выбрать .dndpack").setDisabled(this.busy).onClick(() => input.click()));
        const packs = this.service.packs();
        if (this.preview) {
            const { manifest } = this.preview;
            const box = host.createDiv();
            box.createEl("h3", { text: `Проверен: ${manifest.title} · ${manifest.ruleset} · версия ${manifest.version}` });
            if (!manifest.dependencies.length) box.createEl("p", { text: "Зависимостей нет." });
            for (const line of this.dependencyLines(manifest, packs)) box.createEl("p", { text: line });
            new Setting(box).addButton(button => button.setButtonText("Установить").setDisabled(this.busy).onClick(() => {
                const current = packs.find(pack => pack.manifest.packId === manifest.packId);
                if (current && this.preview && this.service.isCurrentSnapshot(manifest.packId, this.preview.bytes)) {
                    void this.run(async () => { await this.service.importPack(this.preview!.bytes); this.preview = undefined; });
                } else if (current && (current.manifest.ruleset !== manifest.ruleset || (current.published && current.manifest.version >= manifest.version))) {
                    this.message = "Для замены требуется пакет более новой версии той же редакции.";
                    this.render();
                } else if (current) {
                    this.confirmation = { packId: manifest.packId, action: "replace" }; this.render();
                } else void this.run(async () => { await this.service.importPack(this.preview!.bytes); this.preview = undefined; });
            })).addButton(button => button.setButtonText("Отмена").setDisabled(this.busy).onClick(() => { this.preview = undefined; this.confirmation = undefined; this.render(); }));
        }
        if (this.message) host.createEl("p", { text: this.message, attr: { role: "status" } });
        if (this.conflicts) {
            for (const use of this.conflicts.uses) host.createEl("p", { text: `${use.sourceName} (${use.sourceId}) · ${use.field} → ${use.targetId}` });
            for (const id of new Set(this.conflicts.uses.map(use => use.targetId))) {
                if (this.service.resolve(id).status === "deleted") new Setting(host).setName(id).addButton(button => button
                    .setButtonText("Отменить удаление").setDisabled(this.busy).onClick(() => this.run(() => this.service.undoDelete(id))));
            }
        }
        for (const pack of packs) {
            const { manifest, enabled, changes, published } = pack;
            const box = host.createDiv();
            const setting = new Setting(box).setName(`${manifest.title} · ${manifest.ruleset} · ${published ? `версия ${manifest.version}` : "ещё не сохранён"}`)
                .setDesc(`${manifest.packId} · ${changes ? `Локальных изменений: ${changes}` : "Нет локальных изменений"}${changes && published ? ". Экспорт содержит последнюю сохранённую версию, без локальных правок." : ""}`)
                .addToggle(toggle => toggle.setValue(enabled).setDisabled(this.busy).onChange(value => this.run(() => this.service.setPackEnabled(manifest.packId, value))));
            for (const line of this.dependencyLines(manifest, packs)) box.createEl("p", { text: `Зависимость ${line}` });
            for (const use of this.service.unpublishedTargets(manifest.packId)) {
                box.createEl("p", { text: `Для переноса ссылки ${use.sourceId} · ${use.field} → ${use.targetId} сначала сохраните пакет ${use.targetId.split(":")[0]}.` });
            }
            if (changes || !published) setting.addButton(button => button.setButtonText("Сохранить локальные изменения в пакет").setDisabled(this.busy)
                .onClick(() => this.run(() => this.save(manifest.packId))));
            setting.addButton(button => button.setButtonText("Экспортировать").setDisabled(this.busy || !published).onClick(() => this.run(async () => {
                const bytes = await this.service.exportPack(manifest.packId);
                const unpublished = await this.service.unpublishedTargetsInSnapshot(manifest.packId, bytes);
                const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)]));
                const revoke = URL.revokeObjectURL.bind(URL);
                const link = document.createElement("a"); link.href = url; link.download = `${manifest.packId}.dndpack`; link.click();
                setTimeout(() => revoke(url), 1000);
                if (unpublished.length) return `Экспортирован сохранённый снимок. Для переноса целей ссылок сначала сохраните пакеты: ${Array.from(new Set(unpublished.map(use => use.targetId.split(":")[0]))).join(", ")}.`;
            })));
            setting.addButton(button => button.setButtonText("Удалить").setDisabled(this.busy).onClick(() => { this.confirmation = { packId: manifest.packId, action: "delete" }; this.render(); }));
            if (this.confirmation?.packId === manifest.packId) {
                const action = this.confirmation.action;
                const dependents = this.service.dependents(manifest.packId);
                const confirm = new Setting(box).setName(action === "delete" ? "Удалить пакет?" : "Заменить версию пакета?")
                    .setDesc(`${dependents.length && action === "delete" ? `Зависят: ${dependents.map(id => packs.find(item => item.manifest.packId === id)?.manifest.title ?? id).join(", ")}. ` : ""}${changes ? "Есть локальные правки: сохраните или явно отбросьте их." : "Подтвердите действие."}${action === "delete" ? " Перед удалением можно экспортировать сохранённый пакет." : ""}`);
                const execute = async () => {
                    if (action === "delete") await this.service.deletePack(manifest.packId);
                    else { if (!this.preview) throw new Error("Сначала выберите файл."); await this.service.importPack(this.preview.bytes, { replace: true }); this.preview = undefined; }
                    this.confirmation = undefined;
                    if (action === "delete") return "Пакет удалён. Очистка управляемых файлов выполнится при следующем запуске плагина.";
                };
                if (changes) {
                    confirm.addButton(button => button.setButtonText(action === "delete" ? "Сохранить изменения" : "Сохранить и продолжить")
                        .setDisabled(this.busy).onClick(() => this.run(async () => {
                            await this.save(manifest.packId);
                            if (action === "replace") await execute();
                        })));
                    confirm.addButton(button => button.setButtonText("Отбросить и продолжить").setDisabled(this.busy).onClick(() => this.run(async () => { await this.service.discardChanges(manifest.packId); return execute(); })));
                } else confirm.addButton(button => button.setButtonText("Подтвердить").setDisabled(this.busy).onClick(() => this.run(execute)));
                confirm.addButton(button => button.setButtonText("Отмена").setDisabled(this.busy).onClick(() => { this.confirmation = undefined; this.render(); }));
            }
        }
    }
}
