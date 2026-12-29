import { Component, MarkdownRenderer, Modal, Setting, type App } from "obsidian";
import { fromMarkdown } from "mdast-util-from-markdown";
import { mount, unmount } from "svelte";
import PackAutocomplete from "./PackAutocomplete.svelte";
import { entityIdSchema, packEntitySchema, type PackEntity } from "../../../domain/content-pack";
import { PackDeletionConflict, type ContentPackService } from "../../../data/content-pack/service";

type EntityKind = PackEntity["kind"];

const kindLabels: Record<EntityKind, string> = {
    spell: "Заклинание",
    feat: "Черта",
    equipment: "Снаряжение",
    weapon: "Оружие",
    armor: "Доспех",
    "magic-item": "Магический предмет",
    race: "Раса",
    subrace: "Подраса",
    monster: "Существо",
    background: "Предыстория",
    class: "Класс",
    subclass: "Подкласс",
    "rule-group": "Раздел правил",
    rule: "Правило",
    condition: "Состояние",
    scene: "Сцена",
    note: "Заметка",
    track: "Трек",
    asset: "Вложение",
};

const linkPrefix = "#dnd-pack-";

export class ContentPackModal extends Modal {
    private selected = "";
    private opened = false;
    private busy = false;
    private readonly saveIds = new Map<string, string>();
    private readonly editorDrafts = new Map<string, { text: string; revision: string }>();
    private readonly urls = new Set<string>();
    private renderComponent?: Component;
    private items?: HTMLElement;
    private card?: HTMLElement;
    private message?: HTMLElement;
    private conflicts?: HTMLElement;
    private kind?: EntityKind;
    private search = "";
    private level?: number;
    private school = "";
    private unsubscribe?: () => void;
    private editionSelect?: HTMLSelectElement;
    private autocomplete?: { setItems(entities: PackEntity[]): void; getValue(): string };

    constructor(
        app: App,
        private readonly service: ContentPackService,
        private readonly didClose: () => void,
    ) {
        super(app);
    }

    onOpen(): void {
        this.opened = true;
        this.unsubscribe = this.service.subscribe(() => {
            if (this.editionSelect) this.editionSelect.value = this.service.catalogRuleset();
            this.renderList();
            this.renderCard();
        });
        this.setTitle("Каталог пакетов 2.0");
        new Setting(this.contentEl).setName("Редакция каталога").addDropdown(dropdown => {
            this.editionSelect = dropdown.selectEl;
            dropdown.addOptions({ "2014": "2014", "2024": "2024" })
            .setValue(this.service.catalogRuleset()).onChange(value => {
                if (value === "2014" || value === "2024") {
                    void this.run(async () => {
                        await this.service.setCatalog(value);
                        this.selected = "";
                        this.renderList();
                        this.renderCard();
                    });
                }
            });
        });

        new Setting(this.contentEl).setName("Тип").addDropdown(dropdown => dropdown
            .addOptions({ "": "Все", ...kindLabels }).onChange(value => {
                this.kind = value ? value as EntityKind : undefined;
                this.renderList();
            }));
        new Setting(this.contentEl).setName("Название").addText(input => input.onChange(value => {
            this.search = value;
            this.renderList();
        }));
        new Setting(this.contentEl).setName("Уровень заклинания").addDropdown(dropdown => {
            dropdown.addOption("", "Все");
            for (let level = 0; level <= 9; level++) dropdown.addOption(String(level), String(level));
            dropdown.onChange(value => {
                this.level = value === "" ? undefined : Number(value);
                this.renderList();
            });
        });
        new Setting(this.contentEl).setName("Школа заклинания").addText(input => input.onChange(value => {
            this.school = value;
            this.renderList();
        }));

        const autocompleteHost = this.contentEl.createDiv();
        this.autocomplete = mount(PackAutocomplete, { target: autocompleteHost, props: { onSelect: (id: string) => this.select(id) } }) as unknown as NonNullable<typeof this.autocomplete>;
        new Setting(this.contentEl).setName("Полный ID карточки")
            .addButton(button => button.setButtonText("Открыть").onClick(() =>
                this.run(async () => {
                    const entityId = this.autocomplete?.getValue() ?? "";
                    if (!entityIdSchema.safeParse(entityId).success) throw new Error("Укажите ID в формате пакет:карточка.");
                    this.select(entityId);
                })));
        this.message = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
        this.conflicts = this.contentEl.createDiv();
        this.items = this.contentEl.createDiv();
        this.card = this.contentEl.createDiv();
        this.renderList();
    }

    onClose(): void {
        this.opened = false;
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.editionSelect = undefined;
        if (this.autocomplete) void unmount(this.autocomplete);
        this.autocomplete = undefined;
        this.clearPreview();
        this.contentEl.empty();
        this.didClose();
    }

    private renderList(): void {
        const list = this.items;
        if (!this.opened || !list) return;
        list.empty();
        try {
            const items = this.service.list({
                kind: this.kind,
                search: this.search || undefined,
                minLevel: this.level,
                maxLevel: this.level,
                school: this.school.trim() || undefined,
            });
            this.autocomplete?.setItems(items);
            if (!items.length) list.createEl("p", { text: "В каталоге нет подходящих записей." });
            const choices = list.createEl("select", { attr: { "aria-label": "Карточка" } });
            choices.createEl("option", { value: "", text: "Выбрать карточку" });
            for (const entity of items) {
                choices.createEl("option", {
                    value: entity.entityId,
                    text: `${titleOf(entity)} · ${kindLabels[entity.kind]} · ${entity.entityId}`,
                });
            }
            choices.value = items.some(entity => entity.entityId === this.selected) ? this.selected : "";
            choices.addEventListener("change", () => this.select(choices.value));
        } catch (error) {
            this.show(error instanceof Error ? error.message : String(error));
        }
    }

    private select(id: string): void {
        this.selected = id;
        this.renderList();
        this.renderCard();
    }

    private renderCard(): void {
        const details = this.card;
        if (!this.opened || !details) return;
        this.clearPreview();
        details.empty();
        if (!this.selected) return;

        const id = this.selected;
        const packId = id.split(":")[0];
        const result = this.service.resolve(id);
        details.createEl("h3", { text: result.status === "available" ? titleOf(result.entity) : id });
        const actions = new Setting(details).setName(packId);
        actions.addButton(button => button.setButtonText("Сохранить изменения в пакет").onClick(() =>
            this.run(async () => {
                const operationId = this.saveIds.get(packId) ?? crypto.randomUUID();
                this.saveIds.set(packId, operationId);
                const saved = await this.service.save(packId, operationId);
                this.saveIds.delete(packId);
                this.renderList();
                this.renderCard();
                return `Сохранена версия ${saved.version}.`;
            })));
        actions.addButton(button => button.setButtonText("Экспортировать файл").onClick(() =>
            this.run(async () => this.download(packId, await this.service.exportPack(packId)))));

        if (result.status !== "available") {
            details.createEl("p", { text: this.unavailableText(id, result.status) });
            const draft = this.editorDrafts.get(id);
            if (draft) {
                details.createEl("p", { text: "Карточка недоступна. Незаписанный буфер можно скопировать или отбросить." });
                const buffer = details.createEl("textarea", { attr: { "aria-label": "Незаписанный буфер", rows: "12", cols: "56" } });
                buffer.value = draft.text;
                buffer.readOnly = true;
                new Setting(details).addButton(button => button.setButtonText("Отбросить буфер").onClick(() => {
                    this.editorDrafts.delete(id);
                    this.renderCard();
                }));
            }
            if (result.status === "deleted") new Setting(details).addButton(button => button
                .setButtonText("Отменить удаление").onClick(() => this.run(async () => {
                    await this.service.undoDelete(id);
                    this.renderList();
                    this.renderCard();
                    return "Удаление отменено.";
                })));
            return;
        }

        const { entity, revision } = result;
        const preview = details.createDiv();
        const component = new Component();
        this.renderComponent = component;
        component.load();
        void this.renderEntity(entity, preview, component, new Set()).catch(error => {
            if (this.renderComponent === component) preview.createEl("p", { text: String(error) });
        });

        const editor = details.createEl("details");
        editor.createEl("summary", { text: "Редактировать карточку" });
        const body = editor.createEl("textarea", { attr: { "aria-label": "Поля карточки (JSON)", rows: "12", cols: "56" } });
        const draft = this.editorDrafts.get(id);
        body.value = draft?.text ?? JSON.stringify(entity, null, 2);
        editor.open = !!draft;
        body.addEventListener("input", () => {
            const existing = this.editorDrafts.get(id);
            this.editorDrafts.set(id, { text: body.value, revision: existing?.revision ?? revision });
        });
        if (draft && draft.revision !== revision) {
            editor.createEl("p", { text: "Карточка изменилась. Буфер сохранён, но его нельзя записать поверх новой версии." });
            new Setting(editor).addButton(button => button.setButtonText("Отбросить буфер и загрузить текущую версию").onClick(() => {
                this.editorDrafts.delete(id);
                this.renderCard();
            }));
        }
        const edit = new Setting(editor);
        edit.addButton(button => button.setButtonText("Записать локально").onClick(() =>
            this.run(async () => {
                const next = packEntitySchema.parse(JSON.parse(body.value));
                if (next.entityId !== id || next.kind !== entity.kind) throw new Error("ID и тип карточки изменить нельзя.");
                await this.service.edit(next, this.editorDrafts.get(id)?.revision ?? revision);
                this.editorDrafts.delete(id);
                this.renderList();
                this.renderCard();
                return "Правка записана локально.";
            })));
        const confirmation = editor.createEl("details");
        confirmation.createEl("summary", { text: "Удалить карточку" });
        new Setting(confirmation).addButton(button => button
            .setButtonText("Подтвердить удаление").setWarning().onClick(() =>
                this.run(async () => {
                    await this.service.remove(id, revision);
                    this.renderList();
                    this.renderCard();
                    return "Карточка скрыта. Удаление можно отменить до сохранения пакета.";
                })));

        if (entity.kind === "track") {
            const attach = this.fileInput(editor, "Прикрепить аудио", "audio/*", async file => {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const assetId = `${packId}:audio-${crypto.randomUUID()}`;
                await this.service.edit({
                    entityId: assetId,
                    kind: "asset",
                    name: { ru: file.name },
                    data: { fileName: file.name, mediaType: file.type, byteLength: bytes.byteLength },
                }, undefined, bytes);
                this.renderList();
                return `Вложение закреплено локально. Укажите ${assetId} в normalAudioId или combatAudioId.`;
            });
            edit.addButton(button => button.setButtonText("Прикрепить аудио").onClick(() => attach.click()));
        }
    }

    private async renderEntity(
        entity: PackEntity,
        preview: HTMLElement,
        component: Component,
        parents: ReadonlySet<string>,
    ): Promise<void> {
        if (parents.has(entity.entityId)) {
            this.renderLink(preview, entity.entityId, titleOf(entity));
            return;
        }
        const path = new Set(parents).add(entity.entityId);
        if (entity.kind === "spell") {
            const { level, school, time, range, duration, description, upper } = entity.data;
            preview.createEl("p", { text: `Уровень ${level} · ${school} · ${time} · ${range} · ${duration}` });
            await this.renderMarkdown(entity.entityId, description, preview, component, path);
            if (upper !== undefined) await this.renderMarkdown(entity.entityId, upper, preview, component, path);
        } else if (entity.kind === "monster") {
            preview.createEl("p", { text: `Опасность ${entity.data.challengeRating}` });
            if (entity.data.description !== undefined) await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
        } else if (entity.kind === "background") {
            await this.renderMarkdown(entity.entityId, entity.data.associatedMarkdown ?? entity.data.description, preview, component, path);
        } else if (entity.kind === "class" || entity.kind === "subclass") {
            if (entity.kind === "subclass") this.renderLink(preview, entity.data.parentId);
            if (entity.data.content !== undefined) await this.renderMarkdown(entity.entityId, entity.data.content, preview, component, path);
        } else if (entity.kind === "weapon") {
            if (entity.data.description !== undefined) await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
            if (entity.data.special !== undefined) await this.renderMarkdown(entity.entityId, entity.data.special, preview, component, path);
            for (const property of entity.data.properties) {
                if (property.entityId) this.renderLink(preview, property.entityId, property.name);
                else preview.createEl("p", { text: property.name });
                await this.renderMarkdown(entity.entityId, property.description, preview, component, path);
            }
        } else if (entity.kind === "armor") {
            await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
        } else if (entity.kind === "equipment") {
            if (entity.data.categories.length) preview.createEl("p", { text: entity.data.categories.join(", ") });
            await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
        } else if (entity.kind === "feat") {
            if (entity.data.requirements) await this.renderMarkdown(entity.entityId, entity.data.requirements, preview, component, path);
            await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
        } else if (entity.kind === "rule-group" || entity.kind === "rule" || entity.kind === "condition") {
            if (entity.data.description !== undefined) await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
            const groupId = entity.kind === "rule-group" ? entity.data.parentId : entity.data.groupId;
            if (groupId) this.renderLink(preview, groupId);
        } else if (entity.kind === "scene") {
            const { description, campaignName, noteId, trackId, encounterIds } = entity.data;
            if (campaignName) preview.createEl("p", { text: campaignName });
            if (description !== undefined) await this.renderMarkdown(entity.entityId, description, preview, component, path);
            const links: Array<readonly [string | undefined, EntityKind[] | undefined]> = [
                [noteId, ["note"]], [trackId, ["track"]], ...encounterIds.map(id => [id, undefined] as const),
            ];
            for (const [id, kinds] of links) {
                if (!id || this.renderComponent !== component) continue;
                const target = this.service.resolveLink(entity.entityId, id, kinds);
                this.renderLink(preview, id, undefined, target);
                if (target.status === "available" && kinds) {
                    await this.renderEntity(target.entity, preview.createDiv(), component, path);
                }
            }
        } else if (entity.kind === "note") {
            await this.renderMarkdown(entity.entityId, entity.data.markdown, preview, component, path);
        } else if (entity.kind === "track") {
            for (const key of ["normalAudioId", "combatAudioId"] as const) {
                const id = entity.data[key];
                if (!id || this.renderComponent !== component) continue;
                const slot = preview.createDiv();
                slot.createEl("p", { text: key === "normalAudioId" ? "Обычное аудио" : "Боевое аудио" });
                const result = this.service.resolveLink(entity.entityId, id, ["asset"], true);
                if (result.status === "available" && result.entity.kind === "asset") {
                    await this.renderAsset(result.entity, slot, component, entity.data.loop);
                } else {
                    this.renderLink(slot, id, undefined, result);
                }
            }
        } else if (entity.kind === "magic-item" || entity.kind === "race" || entity.kind === "subrace") {
            await this.renderMarkdown(entity.entityId, entity.data.description, preview, component, path);
        } else {
            await this.renderAsset(entity, preview, component);
        }
    }

    private async renderMarkdown(
        sourceId: string,
        markdown: string,
        preview: HTMLElement,
        component: Component,
        parents: ReadonlySet<string>,
    ): Promise<void> {
        if (this.renderComponent !== component) return;
        const container = preview.createDiv();
        await MarkdownRenderer.render(this.app, previewMarkdown(markdown), container, "", component);
        if (this.renderComponent !== component) return;
        const references = container.querySelectorAll<HTMLAnchorElement | HTMLImageElement>(
            `a[href^="${linkPrefix}"], a[data-href^="${linkPrefix}"], img[src^="${linkPrefix}"]`,
        );
        for (const element of Array.from(references)) {
            const embed = element.tagName === "IMG";
            const encoded = [element.getAttribute(embed ? "src" : "href"), element.getAttribute("data-href")]
                .find(value => value?.startsWith(linkPrefix));
            const id = encoded?.slice(linkPrefix.length) ?? "";
            if (!entityIdSchema.safeParse(id).success) continue;
            const holder = element.ownerDocument.createElement(embed ? "div" : "span");
            element.replaceWith(holder);
            const label = (embed ? element.getAttribute("alt") : element.textContent) || undefined;
            const result = this.service.resolveLink(sourceId, id, embed ? ["asset", "note"] : undefined);
            if (embed && result.status === "available") {
                if (label) holder.createEl("span", { text: label });
                await this.renderEntity(result.entity, holder, component, parents);
            } else {
                this.renderLink(holder, id, label, result);
            }
        }
    }

    private renderLink(target: HTMLElement, id: string, text?: string, result = this.service.resolve(id)): void {
        if (result.status !== "available" || !result.entity) {
            target.createEl("span", { text: this.unavailableText(id, result.status, text) });
            return;
        }
        const link = target.createEl("a", { text: text ?? titleOf(result.entity), href: linkPrefix + id });
        link.addEventListener("click", event => {
            event.preventDefault();
            this.select(id);
        });
    }

    private unavailableText(id: string, status: string, label = id): string {
        const reason = status === "disabled" ? "пакет отключён"
            : status === "deleted" ? "ожидает удаления"
            : status === "wrong-ruleset" ? "другая редакция"
            : status === "wrong-kind" ? "неподходящий тип карточки"
            : status === "wrong-media-type" ? "вложение не является аудио"
            : "ссылка недоступна";
        return `${label} (${reason})`;
    }

    private async renderAsset(
        entity: Extract<PackEntity, { kind: "asset" }>,
        target: HTMLElement,
        component: Component,
        loop = false,
    ): Promise<void> {
        if (this.renderComponent !== component) return;
        const { mediaType, fileName } = entity.data;
        try {
            const bytes = await this.service.asset(entity.entityId);
            if (this.renderComponent !== component) return;
            const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mediaType }));
            this.urls.add(url);
            if (mediaType.startsWith("audio/")) {
                const player = target.createEl("audio");
                player.controls = true;
                player.loop = loop;
                player.src = url;
            } else if (mediaType.startsWith("image/")) {
                target.createEl("img", { attr: { src: url, alt: fileName } });
            } else {
                target.createEl("a", { text: fileName, attr: { href: url, download: fileName } });
            }
        } catch (error) {
            if (this.renderComponent === component) target.createEl("p", { text: String(error) });
        }
    }

    private clearPreview(): void {
        this.renderComponent?.unload();
        this.renderComponent = undefined;
        for (const url of this.urls) URL.revokeObjectURL(url);
        this.urls.clear();
    }

    private fileInput(host: HTMLElement, label: string, accept: string, read: (file: File) => Promise<string | void>): HTMLInputElement {
        const input = host.createEl("input", { type: "file", attr: { accept, "aria-label": label } });
        input.hidden = true;
        input.addEventListener("change", () => {
            const file = input.files?.[0];
            input.value = "";
            if (file) void this.run(() => read(file));
        });
        return input;
    }

    private download(packId: string, bytes: Uint8Array): void {
        const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: "application/octet-stream" }));
        const anchor = this.contentEl.createEl("a", { attr: { href: url, download: `${packId}.dndpack` } });
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    private async run(action: () => Promise<void | string>): Promise<void> {
        if (this.busy || !this.opened) return;
        this.busy = true;
        this.show("");
        this.conflicts?.empty();
        try {
            const message = await action();
            if (message) this.show(message);
        } catch (error) {
            if (error instanceof PackDeletionConflict && this.conflicts) {
                this.show("Удаление заблокировано входящими ссылками.");
                const usages = this.conflicts.createEl("ul");
                for (const use of error.uses) {
                    usages.createEl("li", { text: `${use.sourceName} (${use.sourceId}) · ${use.field} → ${use.targetId}` });
                }
                for (const id of new Set(error.uses.map(use => use.targetId))) {
                    if (this.service.resolve(id).status !== "deleted") continue;
                    new Setting(this.conflicts).setName(id).addButton(button => button.setButtonText("Отменить удаление").onClick(() =>
                        this.run(async () => {
                            await this.service.undoDelete(id);
                            this.renderList();
                            this.renderCard();
                            return "Удаление отменено.";
                        })));
                }
            } else {
                this.show(error instanceof Error ? error.message : String(error));
            }
        } finally {
            this.busy = false;
        }
    }

    private show(message: string): void {
        if (this.opened && this.message) this.message.textContent = message;
    }
}

function titleOf(entity: PackEntity): string {
    return entity.name.ru ?? entity.name.en ?? entity.entityId;
}

/** Obsidian renders local anchors; convert only parsed link destinations in the preview. */
function previewMarkdown(markdown: string): string {
    const destinations: Array<{ start: number; end: number; text: string }> = [];
    const nodes: Array<ReturnType<typeof fromMarkdown>["children"][number]> = [...fromMarkdown(markdown).children];
    while (nodes.length) {
        const node = nodes.pop()!;
        if ("children" in node) {
            for (const child of node.children) nodes.push(child);
        }
        if (node.type !== "link" && node.type !== "image" && node.type !== "definition") continue;
        const id = node.url.startsWith("dnd:") ? node.url.slice(4) : "";
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined || !entityIdSchema.safeParse(id).success) continue;
        const source = markdown.slice(start, end);
        const destinationPrefix = node.type === "definition" ? /\]:\s*<?$/ : /\]\(\s*<?$/;
        const literal = `dnd:${id}`;
        if (node.type === "link" && source === `<${literal}>`) {
            destinations.push({ start, end, text: `[${literal}](${linkPrefix}${id})` });
            continue;
        }
        let index = source.indexOf(literal);
        while (index >= 0 && !destinationPrefix.test(source.slice(0, index))) {
            index = source.indexOf(literal, index + literal.length);
        }
        if (index >= 0) {
            destinations.push({ start: start + index, end: start + index + literal.length, text: linkPrefix + id });
        }
    }
    for (const { start, end, text } of destinations.sort((a, b) => b.start - a.start)) {
        markdown = markdown.slice(0, start) + text + markdown.slice(end);
    }
    return markdown;
}
