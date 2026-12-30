import { Setting, type App } from "obsidian";
import type DndStatblockPlugin from "../../../main";
import { packManifestSchema } from "../../../domain/content-pack";
import type { ContentPackService } from "../../../data/content-pack/service";
import { previewVaultTransfer, transferChoices, type TransferPreview } from "./VaultCampaignTransfer";

export function renderCampaignAssembly(
    host: HTMLElement,
    app: App,
    service: ContentPackService,
    plugin: DndStatblockPlugin | undefined,
    selected: Set<string>,
    run: (action: () => Promise<void | string>) => Promise<void>,
    created: (packId: string, bytes: Uint8Array) => void,
): () => void {
    const section = host.createEl("details");
    section.createEl("summary", { text: "Собрать пакет кампании" });
    const packId = section.createEl("input", { attr: { "aria-label": "ID нового пакета", placeholder: "ID нового пакета" } });
    const title = section.createEl("input", { attr: { "aria-label": "Название нового пакета", placeholder: "Название нового пакета" } });
    const copied = section.createDiv();
    const local = section.createDiv();
    const menu = local.createEl("select", { attr: { "aria-label": "Заметка или локальная запись" } });
    menu.hidden = true;
    const queue = local.createEl("ul");
    const result = section.createDiv();
    const paths = new Map<string, string>();
    let actionVersion = 0;
    let preview: TransferPreview | undefined;

    function clearPreview(): void {
        actionVersion++;
        result.empty();
        preview = undefined;
    }
    const showPaths = () => {
        queue.empty();
        for (const [id, label] of paths) {
            const row = queue.createEl("li", { text: label });
            row.createEl("button", { text: "Убрать" }).addEventListener("click", () => {
                paths.delete(id);
                clearPreview();
                showPaths();
            });
        }
    };
    new Setting(local).setName("Заметки Vault, локальные медиа, бой и листы").addButton(button =>
        button.setButtonText("Загрузить список").onClick(() => run(async () => {
            const choices = await transferChoices(app, plugin);
            if (!host.isConnected) return;
            menu.empty();
            menu.createEl("option", { value: "", text: "Добавить запись" });
            choices.forEach(choice => menu.createEl("option", { value: choice.id, text: choice.label }));
            menu.hidden = false;
        })));
    menu.addEventListener("change", () => {
        if (!menu.value) return;
        paths.set(menu.value, menu.selectedOptions[0].text);
        menu.value = "";
        clearPreview();
        showPaths();
    });
    new Setting(section).addButton(button => button.setButtonText("Предпросмотр сборки").onClick(() => run(async () => {
        const version = ++actionVersion;
        const id = packId.value.trim();
        const name = title.value.trim();
        const manifest = packManifestSchema.parse({
            format: "dnd-dm-tools-pack", formatVersion: 1, packId: id, title: name,
            version: 1, ruleset: service.catalogRuleset(), dependencies: [],
        });
        if (service.packs().some(pack => pack.manifest.packId === id)) throw new Error("Идентификатор пакета уже занят.");
        const chosen = [...selected];
        const prepared = paths.size ? await previewVaultTransfer(app, service, [...paths.keys()], plugin)
            : { entities: [], bytes: new Map<string, Uint8Array>(), links: [], skipped: [] };
        if (version !== actionVersion || !host.isConnected) return;
        result.empty();
        const plan = service.describeAssembly(manifest, chosen, prepared.entities);
        preview = prepared;
        const heading = result.createEl("h4", { text: `${manifest.title} · ${manifest.ruleset}` });
        heading.tabIndex = -1;
        heading.focus();
        const labels = { note: "Заметка", asset: "Вложение" } as const;
        renderGroup(result, "Карточки и файлы", plan.entities.map(entity =>
            `${entity.kind === "note" || entity.kind === "asset" ? labels[entity.kind] + " · " : ""}${entity.name.ru ?? entity.name.en} · ${entity.entityId}${entity.kind === "asset" ? ` · ${entity.data.byteLength} Б` : ""}`));
        renderGroup(result, "Зависимости пакета", plan.manifest.dependencies.map(dependency => dependency.title ?? dependency.packId));
        const reasons = { "missing-target": "цель отсутствует", "disabled-target": "пакет отключён",
            "deleted-target": "карточка ожидает удаления", "wrong-ruleset": "другая редакция",
            "wrong-kind": "неподходящий тип карточки", "wrong-media-type": "неподходящий MIME-тип вложения" };
        renderGroup(result, "Недоступные зависимости", (plan.diagnostics ?? []).map(issue =>
            `${issue.sourceId} → ${issue.targetId} · ${reasons[issue.code]}`));
        renderGroup(result, "Связи переносимых записей", prepared.links);
        renderGroup(result, "Пропуски переноса", prepared.skipped);
        if (prepared.skipped.length) result.createEl("p", { text: "Для пропущенных ссылок сохранится текст исходной заметки или снимок записи." });
        new Setting(result).addButton(button => button.setButtonText("Создать и скачать .dndpack").onClick(() => run(async () => {
            if (preview !== prepared || !host.isConnected) return;
            const packageFile = await service.assemble(manifest, chosen, prepared.entities, prepared.bytes);
            created(manifest.packId, packageFile.bytes);
            paths.clear();
            selected.clear();
            showPaths();
            refresh();
            const closeNotice = `Пакет «${manifest.title}» создан.`;
            return packageFile.diagnostics.length ? `${closeNotice} Недоступных ссылок: ${packageFile.diagnostics.length}.` : closeNotice;
        }))).addButton(button => button.setButtonText("Отменить").onClick(clearPreview));
    })));
    packId.addEventListener("input", clearPreview);
    title.addEventListener("input", clearPreview);
    let lastRuleset = service.catalogRuleset();
    function refresh(): void {
        const ruleset = service.catalogRuleset();
        if (ruleset !== lastRuleset) {
            lastRuleset = ruleset;
            selected.clear();
        }
        clearPreview();
        copied.empty();
        if (selected.size) {
            const list = copied.createEl("ul", { attr: { "aria-label": "Выбранные карточки" } });
            for (const id of selected) {
                const entity = service.getVisible(id)?.entity;
                const row = list.createEl("li", { text: entity ? `${entity.name.ru ?? entity.name.en} · ${id}` : id });
                row.createEl("button", { text: "Убрать" }).addEventListener("click", () => {
                    selected.delete(id);
                    refresh();
                });
            }
        }
    }
    return refresh;
}

function renderGroup(host: HTMLElement, title: string, values: readonly string[]): void {
    if (!values.length) return;
    host.createEl("h5", { text: title });
    const list = host.createEl("ul");
    values.forEach(text => list.createEl("li", { text }));
}
