import { Component, MarkdownRenderer, Modal, Setting, type App } from "obsidian";
import { FullAdventure } from "@dnd-dm-tools/design-system";
import { applyTextEdits, linkDestinationEdits, noteFragment } from "../../../domain/content-pack/markdown";
import { referencesOf } from "../../../domain/content-pack/references";
import type DndStatblockPlugin from "../../../main";
import { mimeFromFileName } from "./VaultCampaignTransfer";
import { renderCampaignAssembly } from "./CampaignAssembly";
import { createLssCharacterIframeUrl } from "../../../data/services/LssCharacterSheetService";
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
    adventure: "Приключение",
    scene: "Сцена",
    playlist: "Плейлист",
    encounter: "Встреча",
    "character-sheet": "Лист персонажа",
    note: "Заметка",
    track: "Трек",
    asset: "Вложение",
};

const linkPrefix = "#dnd-pack-";

export class ContentPackModal extends Modal {
    private selected = "";
    private selectedSection = "";
    private opened = false;
    private busy = false;
    private readonly assemblySelection = new Set<string>();
    private updateAssembly?: () => void;
    private readonly graphViews: Array<Record<string, unknown>> = [];
    private readonly players = new Set<HTMLAudioElement>();
    private volume = 1;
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
        private readonly plugin?: DndStatblockPlugin,
    ) {
        super(app);
    }

    onOpen(): void {
        this.opened = true;
        this.volume = this.plugin?.getMediaState().musicVolume ?? 1;
        this.unsubscribe = this.service.subscribe(() => {
            if (this.editionSelect) this.editionSelect.value = this.service.catalogRuleset();
            this.renderList();
            this.renderCard();
            this.updateAssembly?.();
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
        this.updateAssembly = renderCampaignAssembly(this.contentEl, this.app, this.service, this.plugin, this.assemblySelection,
            action => this.run(action), (packId, bytes) => { if (this.opened) this.download(packId, bytes); });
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

    private select(id: string, section = ""): void {
        this.selected = id;
        this.selectedSection = section;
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
        actions.addButton(button => button.setButtonText("Добавить в сборку").onClick(() => {
            this.assemblySelection.add(id);
            this.updateAssembly?.();
            this.show(`Карточка «${titleOf(entity)}» добавлена в сборку.`);
        }));
        const preview = details.createDiv();
        const component = new Component();
        this.renderComponent = component;
        component.load();
        void this.renderEntity(entity, preview, component, new Set()).then(() => {
            if (this.renderComponent === component && this.selectedSection && entity.kind === "note") {
                focusNoteSection(preview, this.selectedSection);
            }
        }).catch(error => {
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

        if (entity.kind === "asset") {
            const replace = this.fileInput(editor, "Заменить файл вложения", "*/*", async file => {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const next = packEntitySchema.parse(JSON.parse(body.value));
                if (next.entityId !== id || next.kind !== "asset") throw new Error("ID и тип карточки изменить нельзя.");
                await this.service.edit({ ...next, data: { fileName: file.name, mediaType: file.type || mimeFromFileName(file.name), byteLength: bytes.length } },
                    this.editorDrafts.get(id)?.revision ?? revision, bytes);
                this.editorDrafts.delete(id);
                this.renderCard();
                return "Вложение заменено локально.";
            });
            edit.addButton(button => button.setButtonText("Заменить файл").onClick(() => replace.click()));
        }

        if (entity.kind === "track") {
            const details = editor.createDiv();
            const atmosphere = details.createEl("input", { attr: { "aria-label": "Атмосфера" } });
            atmosphere.value = entity.data.atmosphere ?? "";
            const loopLabel = details.createEl("label", { text: "Повторять трек " });
            const loop = loopLabel.createEl("input", { type: "checkbox" });
            loop.checked = entity.data.loop;
            const trackActions = new Setting(details);
            trackActions.addButton(button => button.setButtonText("Сохранить параметры трека").onClick(() =>
                this.run(async () => {
                    const value = atmosphere.value === "" && entity.data.atmosphere === undefined ? undefined : atmosphere.value;
                    await this.service.edit({ ...entity, data: { ...entity.data, atmosphere: value, loop: loop.checked } }, revision);
                    return "Правка трека записана локально.";
                })));
            const slots = { normalAudioId: "Обычное аудио", combatAudioId: "Боевое аудио" } as const;
            for (const slot of ["normalAudioId", "combatAudioId"] as const) {
                const attach = this.fileInput(details, slots[slot], "audio/*", async file => {
                    const bytes = new Uint8Array(await file.arrayBuffer());
                    const mediaType = file.type.startsWith("audio/") ? file.type : mimeFromFileName(file.name);
                    await this.service.attachTrackAudio(entity, revision, slot, file.name, mediaType, bytes);
                    return `${slots[slot]} закреплено локально.`;
                });
                trackActions.addButton(button => button.setButtonText(`Загрузить: ${slots[slot]}`).onClick(() => attach.click()));
            }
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
        } else if (entity.kind === "adventure") {
            const d = entity.data;
            const nodes = d.scenes.map(({ sceneId, x, y }) => {
                const result = this.service.resolveLink(entity.entityId, sceneId, ["scene"]);
                return { id: sceneId, position: { x, y }, note: {
                    title: result.status === "available" ? titleOf(result.entity) : this.unavailableText(sceneId, result.status),
                } };
            });
            this.graphViews.push(mount(FullAdventure, { target: preview.createDiv(), props: {
                russianName: titleOf(entity), entityLink: entity.entityId, campaignName: d.campaignName,
                theme: document.body.classList.contains("theme-dark") ? "dark" : "light",
                nodes, links: d.links.map(({ edgeId, ...link }) => ({ id: edgeId, ...link })),
                onSceneOpen: (sceneId: string) => this.select(sceneId),
            } }));
            if (d.description !== undefined) await this.renderMarkdown(entity.entityId, d.description, preview, component, path);
            if (this.renderComponent === component) this.renderCampaignLinks(entity, preview, ["adventure.note", "adventure.playlist"]);
        } else if (entity.kind === "playlist") {
            if (entity.data.atmosphere !== undefined) preview.createEl("p", { text: entity.data.atmosphere });
            const tracks = preview.createEl("ol");
            for (const { trackId } of entity.data.items) {
                this.renderLink(tracks.createEl("li"), trackId, undefined, this.service.resolveLink(entity.entityId, trackId, ["track"]));
            }
        } else if (entity.kind === "encounter") {
            const { round, activeParticipantId, participants } = entity.data;
            if (round !== undefined) preview.createEl("p", { text: `Раунд ${round}` });
            this.renderCampaignLinks(entity, preview, ["encounter.note"]);
            for (const [index, participant] of participants.entries()) {
                const row = preview.createDiv();
                const active = participant.participantId === activeParticipantId;
                row.createEl("h4", { text: participant.name + (active ? " · ход" : "") });
                row.createEl("p", { text: `Инициатива ${participant.initiative} · КД ${participant.armorClass} · HP ${participant.hpCurrent}/${participant.hpMax} (+${participant.hpTemporary})` });
                if (participant.isConcentrating) row.createEl("p", { text: "Концентрация" });
                if (participant.isDead) row.createEl("p", { text: "Погиб" });
                for (const slot of participant.spellSlots ?? []) row.createEl("div", { text: `Ячейки ${slot.level}: ${slot.total - slot.used}/${slot.total}` });
                for (const resource of participant.resources ?? []) row.createEl("div", { text: `${resource.name}: ${resource.total - resource.used}/${resource.total}` });
                this.renderCampaignLinks(entity, row, ["encounter.monster", "encounter.character-sheet", "encounter.image"], index);
                for (const condition of participant.conditions) {
                    const state = row.createDiv();
                    this.renderLink(state, condition.conditionId, undefined, this.service.resolveLink(entity.entityId, condition.conditionId, ["condition"]));
                    if (condition.expiresOnRound !== null) state.createEl("span", { text: ` · до раунда ${condition.expiresOnRound}` });
                }
            }
        } else if (entity.kind === "character-sheet") {
            const { character, externalLssId, portraitId, tags } = entity.data;
            if (tags.length) preview.createEl("p", { text: tags.join(", ") });
            if (externalLssId) {
                const href = createLssCharacterIframeUrl(externalLssId);
                if (href) preview.createEl("a", { text: "Открыть в LongStoryShort", href, attr: { target: "_blank", rel: "noopener noreferrer" } });
            }
            if (character) {
                const { info, stats, vitality } = character;
                preview.createEl("p", { text: [info.race.value, info.charClass.value, `Уровень ${info.level.value}`, info.playerName.value].filter(Boolean).join(" · ") });
                preview.createEl("p", { text: `КД ${vitality.ac.value} · HP ${vitality["hp-current"].value}/${vitality["hp-max"].value}` });
                preview.createEl("p", { text: Object.entries(stats).map(([ability, stat]) => `${ability.toUpperCase()} ${stat.score}`).join(" · ") });
                if (info.classes?.value.length) {
                    const classes = preview.createEl("ul");
                    for (const entry of info.classes.value) classes.createEl("li", {
                        text: [entry.className, entry.subclassName, String(entry.level)].filter(Boolean).join(" · "),
                    });
                }
                const inventory = [...(character.equipmentList ?? []), ...character.weaponsList];
                if (inventory.length) {
                    const details = preview.createEl("details");
                    details.createEl("summary", { text: "Снаряжение и оружие" });
                    const list = details.createEl("ul");
                    for (const item of inventory) list.createEl("li", { text: item.name.value });
                }
                const spells = Object.values(character.spells.levels).flatMap(level => level.spells);
                if (spells.length) {
                    const details = preview.createEl("details");
                    details.createEl("summary", { text: "Заклинания" });
                    const list = details.createEl("ul");
                    for (const spell of spells) list.createEl("li", { text: `${spell.name} · ${spell.level}` });
                }
            }
            this.renderCampaignLinks(entity, preview, referencesOf(entity).filter(ref => !ref.role.startsWith("markdown.")).map(ref => ref.role));
            const portrait = portraitId && this.service.resolveLink(entity.entityId, portraitId, ["asset"]);
            if (portrait && portrait.status === "available" && portrait.entity.kind === "asset" && portrait.entity.data.mediaType.startsWith("image/")) {
                await this.renderAsset(portrait.entity, preview, component);
            }
        } else if (entity.kind === "scene") {
            const { description, campaignName, noteId, trackId, encounterIds } = entity.data;
            if (campaignName) preview.createEl("p", { text: campaignName });
            if (description !== undefined) await this.renderMarkdown(entity.entityId, description, preview, component, path);
            const links: Array<readonly [string | undefined, EntityKind[] | undefined]> = [
                [noteId, ["note"]], [trackId, ["track"]], ...encounterIds.map(id => [id, ["encounter"] as EntityKind[]] as const),
            ];
            for (const [id, kinds] of links) {
                if (!id || this.renderComponent !== component) continue;
                const target = this.service.resolveLink(entity.entityId, id, kinds);
                this.renderLink(preview, id, undefined, target);
                if (target.status === "available" && target.entity.kind !== "encounter") {
                    await this.renderEntity(target.entity, preview.createDiv(), component, path);
                }
            }
        } else if (entity.kind === "note") {
            await this.renderMarkdown(entity.entityId, entity.data.markdown, preview, component, path);
        } else if (entity.kind === "track") {
            if (entity.data.atmosphere !== undefined) preview.createEl("p", { text: entity.data.atmosphere });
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

    private renderCampaignLinks(entity: PackEntity, target: HTMLElement, roles: readonly string[], ordinal?: number): void {
        for (const ref of referencesOf(entity)) {
            if (!roles.includes(ref.role) || (ordinal !== undefined && ref.ordinal !== ordinal)) continue;
            const result = this.service.resolveLink(entity.entityId, ref.targetId, ref.kinds && [...ref.kinds], ref.audio, ref.image);
            this.renderLink(target.createDiv(), ref.targetId, undefined, result);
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
            const destination = encoded?.slice(linkPrefix.length) ?? "";
            const hash = destination.indexOf("#");
            const id = hash < 0 ? destination : destination.slice(0, hash);
            const section = hash < 0 ? "" : destination.slice(hash + 1);
            if (!entityIdSchema.safeParse(id).success) continue;
            const holder = element.ownerDocument.createElement(embed ? "div" : "span");
            element.replaceWith(holder);
            const label = (embed ? element.getAttribute("alt") : element.textContent) || undefined;
            const result = this.service.resolveLink(sourceId, id, embed ? ["asset", "note"] : undefined);
            if (embed && result.status === "available") {
                if (label) holder.createEl("span", { text: label });
                if (section && result.entity.kind === "note" && !parents.has(id)) {
                    const excerpt = noteFragment(result.entity.data.markdown, section);
                    if (excerpt === undefined) holder.createEl("p", { text: `Фрагмент заметки не найден: ${sectionLabel(section)}` });
                    else await this.renderMarkdown(id, excerpt, holder, component, new Set(parents).add(id));
                } else await this.renderEntity(result.entity, holder, component, parents);
            } else {
                this.renderLink(holder, id, label, result, section);
            }
        }
    }

    private renderLink(target: HTMLElement, id: string, text?: string, result = this.service.resolve(id), section = ""): void {
        if (result.status !== "available" || !result.entity) {
            target.createEl("span", { text: this.unavailableText(id, result.status, text) });
            return;
        }
        const link = target.createEl("a", { text: text ?? titleOf(result.entity), href: linkPrefix + id + (section ? `#${section}` : "") });
        link.addEventListener("click", event => {
            event.preventDefault();
            this.select(id, section);
        });
    }

    private unavailableText(id: string, status: string, label = id): string {
        const reason = status === "disabled" ? "пакет отключён"
            : status === "deleted" ? "ожидает удаления"
            : status === "wrong-ruleset" ? "другая редакция"
            : status === "wrong-kind" ? "неподходящий тип карточки"
            : status === "wrong-media-type" ? "неподходящий MIME-тип вложения"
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
                player.volume = this.volume;
                this.players.add(player);
                player.addEventListener("play", () => {
                    for (const current of this.players) if (current !== player && !current.paused) current.pause();
                });
                player.addEventListener("volumechange", () => { this.volume = player.volume; });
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
        for (const view of this.graphViews.splice(0)) void unmount(view);
        for (const player of this.players) {
            if (!player.paused) player.pause();
            player.removeAttribute("src");
        }
        this.players.clear();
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
    return applyTextEdits(markdown, linkDestinationEdits(markdown, url => {
        if (!url.startsWith("dnd:")) return;
        const target = url.slice(4);
        const id = target.split("#", 1)[0];
        if (entityIdSchema.safeParse(id).success) return linkPrefix + target;
    }));
}

function focusNoteSection(note: HTMLElement, fragment: string): void {
    const section = sectionLabel(fragment);
    const normalized = (name: string) => name.trim().replace(/\s+/g, "-").toLowerCase();
    const candidates = note.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6,[data-block-id]");
    const heading = Array.from(candidates).find(element => element.dataset.blockId === section.replace(/^\^/, "")
        || normalized(element.id || element.dataset.heading || element.textContent || "") === normalized(section));
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView?.({ block: "nearest" });
}

function sectionLabel(fragment: string): string {
    try { return decodeURIComponent(fragment); } catch { return fragment; }
}
