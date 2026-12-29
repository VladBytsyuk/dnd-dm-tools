<script lang="ts">
	import { PluginNotice as Notice } from "src/ui/PluginNotice";
	import {
		FullStatblock, FullSpell, FullWeapon, FullArmor, FullEquipment, FullArtifact,
		FullFeat, FullBackground, FullRace, FullClass,
		type FullStatblockViewModel,
		type FullSpellViewModel,
		type FullWeaponViewModel,
		type FullArmorViewModel,
		type FullEquipmentViewModel,
		type FullArtifactViewModel,
		type FullFeatViewModel,
		type FullBackgroundViewModel,
		type FullRaceViewModel,
		type FullClassViewModel,
	} from "@dnd-dm-tools/design-system";
	import type { PanelKey } from "src/domain/models/assistant/AssistantWorkspace";
	import type { IUiEventListener } from "src/domain/listeners/ui_event_listener";
	import type { ItemSaveContext, ItemSaveResult } from "src/domain/models/common/EntityOrigin";
	import { resolveDndEntityLink } from "src/domain/listeners/html_link_listener";
	import { copyMonsterToClipboard, copySpellToClipboard, copyWeaponToClipboard, copyArmorToClipboard, copyEquipmentToClipboard, copyArtifactToClipboard, copyBackgroundToClipboard, copyFeatToClipboard, copyRaceToClipboard, copyClassToClipboard, getActionEntityFromClipboard, getMarkdownCodeBlockFromClipboard, showClipboardNotice, type ClipboardActionEntity } from "src/data/clipboard";
	import { createMonsterWeaponActionForPaste } from "src/domain/models/monster/monsterWeaponAction";
	import type { FullMonster } from "src/domain/models/monster/FullMonster";
	import type { FullSpell as FullSpellDomain } from "src/domain/models/spell/FullSpell";
	import type { FullWeapon as FullWeaponDomain } from "src/domain/models/weapon/FullWeapon";
	import type { FullArmor as FullArmorDomain } from "src/domain/models/armor/FullArmor";
	import type { FullItem } from "src/domain/models/items/FullItem";
	import type { FullArtifact as FullArtifactDomain } from "src/domain/models/artifact/FullArtifact";
	import type { FullBackground as FullBackgroundDomain } from "src/domain/models/background/FullBackground";
	import type { FullFeat as FullFeatDomain } from "src/domain/models/feat/FullFeat";
	import type { FullRace as FullRaceDomain } from "src/domain/models/race/FullRace";
	import type { FullClass as FullClassDomain } from "src/domain/models/class/FullClass";
	import { baseDmScreenItems } from "src/assets/data/dm_screen";
	import type { DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
	import { applyFullViewModel, cloneDesignData, entityUrlPrefix, pruneEmptyFullViewModel, toFullViewModel, type FullViewModel } from "./adapters";
	import { theme as appTheme, Theme } from "src/ui/theme";
	import { onMount } from "svelte";
	import { DiceRollersManager } from "src/ui/layout/dice-roller/DiceRollersManager";
	import PackArtifactDetailsEditor from "./PackArtifactDetailsEditor.svelte";
	import PackMarkdown from "src/ui/layout/uikit/PackMarkdown.svelte";
	import PackBackgroundTablesEditor from "./PackBackgroundTablesEditor.svelte";
	import PackClassProgressionEditor from "./PackClassProgressionEditor.svelte";
	import PackRaceFieldsEditor from "./PackRaceFieldsEditor.svelte";
	import PackMonsterListsEditor, { type MonsterLists } from "./PackMonsterListsEditor.svelte";
	import { Component, type App } from "obsidian";
	import { renderPackStatblock } from "./renderPackStatblock";

	type Props = {
		panelKey: PanelKey; currentItem: any; uiEventListener: IUiEventListener;
		actionRequest?: { id: number; command: "edit" | "save" | "cancel" | "copy" | "paste" };
		onEditorStateChange?: (state: { editing: boolean; saving: boolean }) => void;
		onItemSave?: (item: any, context: ItemSaveContext) => ItemSaveResult | Promise<ItemSaveResult>;
	};
	let { panelKey, currentItem, uiEventListener, actionRequest = { id: 0, command: "edit" }, onEditorStateChange, onItemSave }: Props = $props();
	type ActionSectionKey = "actions" | "bonusActions" | "reactions" | "legendaryActions" | "mythicActions";
	const theme = $derived($appTheme === Theme.Dark ? "dark" : "light");
	let editing = $state(false);
	let saving = $state(false);
	let owlbearIntegrationEnabled = $state(false);
	$effect(() => {
		if (panelKey !== "bestiary") return;
		const listener = uiEventListener;
		const refresh = () => { owlbearIntegrationEnabled = listener.isOwlbearIntegrationEnabled?.() ?? false; };
		refresh();
		return listener.subscribeOwlbearRuntimeStatus?.(refresh);
	});
	function createDraft() { return toFullViewModel(panelKey, currentItem); }
	let draft = $state<FullViewModel>(createDraft());
	let renderedStatblock = $state<FullStatblockViewModel>();
	$effect(() => {
		const app = (uiEventListener as IUiEventListener & { app?: App }).app;
		if (panelKey !== "bestiary" || currentItem.origin !== "pack" || editing || !app) {
			renderedStatblock = undefined;
			return;
		}
		const source = cloneDesignData(draft as FullStatblockViewModel);
		const component = new Component();
		component.load();
		let active = true;
		renderedStatblock = undefined;
		void renderPackStatblock(source, app, component).then(result => {
			if (active) renderedStatblock = result;
		}).catch(console.error);
		return () => { active = false; component.unload(); };
	});
	let monsterLists: MonsterLists = $state({});
	let changedMonsterLists = new Set<keyof MonsterLists>();
	let packSourcePages: string | undefined = $state();
	let packTypeOrder: number | undefined = $state();
	let packMastery: string | undefined = $state();
	let packRaceParent: string | undefined = $state();
	let packRaceImage: string | undefined = $state();
	$effect.pre(() => {
		if (!editing && !saving) {
			draft = cloneDesignData(toFullViewModel(panelKey, currentItem));
			packSourcePages = currentItem.source?.pages;
			packTypeOrder = currentItem.type?.order;
			packMastery = currentItem.mastery2024;
			packRaceParent = currentItem.parentId;
			packRaceImage = currentItem.imageId;
		}
	});
	let pastedEntityBase: Record<string, any> | undefined = $state();
	let validationError = $state("");
	let handledActionRequest = 0;
	const isClass = $derived(panelKey === "classes");
	const entityLinkHandler = async (link: { href: string; label: string }) => { const result = resolveDndEntityLink(uiEventListener, link.href); if (result) await result; };
	function findWeaponPropertyUrl(name: string): string | undefined {
		const find = (items: DmScreenItem[]): string | undefined => {
			for (const item of items) {
				if (item.group === "Свойства оружия" && (item.name.rus === name || item.name.eng === name)) return item.url;
				const nested = item.children && find(item.children);
				if (nested) return nested;
			}
			return undefined;
		};
		return find(baseDmScreenItems);
	}
	const imageResolver = (image: string) => uiEventListener.onImageRequested(image);
	async function sendImageToOwlbear(source: string, name: string) {
		try {
			await uiEventListener.onOwlbearPreviewRequested?.(source, name);
			new Notice("Изображение отправлено в Owlbear.");
		} catch (error) {
			new Notice(error instanceof Error ? error.message : "Не удалось отправить изображение в Owlbear.");
		}
	}
	let container: HTMLDivElement;
	onMount(() => {
		const diceRollers = DiceRollersManager.create(uiEventListener, container);
		diceRollers.onMount();
		const requestedImages = new WeakSet<HTMLImageElement>();
		let active = true;
		const observer = new MutationObserver(() => {
			diceRollers.onMount();
			for (const image of Array.from(container.querySelectorAll<HTMLImageElement>('img[src^="dnd:"]'))) {
				if (requestedImages.has(image)) continue;
				requestedImages.add(image);
				void imageResolver(image.getAttribute("src") ?? "").then(url => {
					if (active && image.isConnected) { if (url) image.src = url; else image.removeAttribute("src"); }
				}).catch(console.error);
			}
		});
		observer.observe(container, { childList: true, subtree: true });
		return () => {
			active = false;
			observer.disconnect();
			diceRollers.onDestroy();
		};
	});
	$effect(() => {
		if (actionRequest.id <= handledActionRequest) return;
		handledActionRequest = actionRequest.id;
		if (actionRequest.command === "edit") beginEdit();
		else if (actionRequest.command === "cancel") cancelEdit();
		else if (actionRequest.command === "save") void save();
		else if (actionRequest.command === "paste") void pasteFromClipboard();
		else void copyFullItem();
	});

	function beginEdit() {
		if (editing || (isClass && currentItem.origin !== "pack")) return;
		pastedEntityBase = undefined;
		monsterLists = cloneDesignData(currentItem as MonsterLists);
		changedMonsterLists = new Set();
		draft = cloneDesignData(toFullViewModel(panelKey, currentItem));
		if (!currentItem.url) draft.entityLink = currentItem.origin === "pack" ? "" : entityUrlPrefix(panelKey);
		else if ((currentItem.origin ?? "remote") === "remote") draft.entityLink = `${currentItem.url}_`;
		validationError = "";
		editing = true;
		onEditorStateChange?.({ editing, saving });
	}
	function showCopyNotice(text: string) {
		showClipboardNotice(text);
	}
	function moveList<T>(items: T[], from: number, to: number) {
		if (to < 0 || to >= items.length) return;
		const [item] = items.splice(from, 1);
		items.splice(to, 0, item);
	}
	const clipboardBlockNames: Partial<Record<PanelKey, string>> = {
		bestiary: "statblock", spellbook: "spell", arsenal: "weapon", armory: "armor",
		equipment: "equip", artifactory: "artifact", backgrounds: "background",
		feats: "feat", races: "race", classes: "dnd-class",
	};
	function isPasteableEntity(value: unknown): value is Record<string, any> {
		if (!value || typeof value !== "object" || Array.isArray(value)) return false;
		const item = value as Record<string, any>;
		return Boolean(item.name && typeof item.name === "object" && !Array.isArray(item.name)
			&& typeof item.name.rus === "string" && typeof item.name.eng === "string"
			&& typeof item.url === "string");
	}
	async function pasteFromClipboard() {
		if (!editing) return;
		const blockName = clipboardBlockNames[panelKey];
		if (!blockName) return;
		try {
			const item = await getMarkdownCodeBlockFromClipboard<Record<string, any>>(blockName);
			if (!isPasteableEntity(item)) {
				new Notice("В буфере нет корректного Markdown-блока этой сущности.");
				return;
			}
			const nextDraft = cloneDesignData(toFullViewModel(panelKey, item));
			if (currentItem.url && item.url === currentItem.url) nextDraft.entityLink = draft.entityLink;
			draft = nextDraft;
			pastedEntityBase = cloneDesignData(item);
			validationError = "";
			new Notice("Данные вставлены из буфера обмена.");
		} catch (error) {
			console.error("Failed to paste entity from clipboard:", error);
			new Notice("Не удалось прочитать корректный Markdown-блок из буфера обмена.");
		}
	}
	function isValidActionEntity(value: ClipboardActionEntity | undefined): value is ClipboardActionEntity {
		if (!value?.item || typeof value.item !== "object") return false;
		const { kind, item } = value;
		const prefixes = { weapon: "/weapons/", spell: "/spells/", equip: "/items/", artifact: "/items/magic/" };
		return typeof item.name?.rus === "string" && Boolean(item.name.rus.trim())
			&& typeof item.url === "string" && item.url.startsWith(prefixes[kind])
			&& (kind === "weapon" || typeof item.description === "string");
	}
	async function pasteAction(sectionKey: ActionSectionKey) {
		if (!editing || panelKey !== "bestiary") return;
		try {
			const source = await getActionEntityFromClipboard();
			if (!isValidActionEntity(source)) {
				new Notice("В буфере нет корректного блока оружия, заклинания, предмета или артефакта.");
				return;
			}
			const item = source.item;
			const action = source.kind === "weapon"
				? createMonsterWeaponActionForPaste(applyFullViewModel("bestiary", pastedEntityBase ?? currentItem, draft) as FullMonster, source.item)
				: { name: item.name.rus.trim(), value: item.description };
			if (!action) {
				new Notice("Недостаточно данных для действия: у оружия нет описания или параметров атаки.");
				return;
			}
			const statblock = draft as FullStatblockViewModel;
			const section = statblock[sectionKey] ?? { title: "", items: [] };
			section.items = [...section.items, { title: action.name, html: String(action.value ?? ""), entityUrl: item.url }];
			statblock[sectionKey] = section;
			new Notice(`«${action.name}» добавлено в раздел «${section.title}».`);
		} catch (error) {
			console.error("Failed to paste a statblock action:", error);
			new Notice("Не удалось прочитать действие из буфера обмена.");
		}
	}
	function cancelEdit() {
		if (saving) return;
		editing = false;
		pastedEntityBase = undefined;
		validationError = "";
		draft = cloneDesignData(toFullViewModel(panelKey, currentItem));
		onEditorStateChange?.({ editing, saving });
	}
	async function save() {
		if (saving || !editing) return;
		if (!draft.entityLink.trim()) { validationError = "Укажите URL сущности. Для внешней записи задайте новый URL ручной копии."; return; }
		if (currentItem.origin !== "manual" && currentItem.origin !== "pack" && draft.entityLink === currentItem.url) { validationError = "Для внешней записи укажите новый URL ручной копии."; return; }
		saving = true;
		onEditorStateChange?.({ editing, saving });
		try {
			const cleanedDraft = currentItem.origin === "pack" ? cloneDesignData(draft) : pruneEmptyFullViewModel(panelKey, draft);
			const next = applyFullViewModel(panelKey, pastedEntityBase ?? currentItem, cleanedDraft);
			if (panelKey === "bestiary" && currentItem.origin === "pack") for (const key of changedMonsterLists) {
				if (monsterLists[key] === undefined) delete next[key];
				else next[key] = cloneDesignData(monsterLists[key]);
			}
			if (currentItem.origin === "pack" && next.source) next.source.pages = packSourcePages;
			if (currentItem.origin === "pack" && (panelKey === "arsenal" || panelKey === "armory")) next.type.order = packTypeOrder;
			if (currentItem.origin === "pack" && panelKey === "arsenal") next.mastery2024 = packMastery;
			if (currentItem.origin === "pack" && panelKey === "races") { next.parentId = packRaceParent; next.imageId = packRaceImage; }
			const result = await onItemSave?.(next, { originalUrl: currentItem.url || undefined, originalOrigin: currentItem.origin ?? "remote" });
			if (!result || result.ok) { if (currentItem.origin !== "pack") currentItem = next; draft = cleanedDraft; editing = false; pastedEntityBase = undefined; validationError = ""; }
			else validationError = result.message;
		} catch (error) { validationError = error instanceof Error ? error.message : "Не удалось сохранить сущность."; }
		finally {
			saving = false;
			onEditorStateChange?.({ editing, saving });
		}
	}
	function copyFullItem() {
		if (panelKey === "classes") return copyClassToClipboard(currentItem as FullClassDomain);
		const item = applyFullViewModel(panelKey, pastedEntityBase ?? currentItem, draft);
		switch (panelKey) {
			case "bestiary": return copyMonsterToClipboard(item as FullMonster);
			case "spellbook": return copySpellToClipboard(item as FullSpellDomain);
			case "arsenal": return copyWeaponToClipboard(item as FullWeaponDomain);
			case "armory": return copyArmorToClipboard(item as FullArmorDomain);
			case "equipment": return copyEquipmentToClipboard(item as FullItem);
			case "artifactory": return copyArtifactToClipboard(item as FullArtifactDomain);
			case "backgrounds": return copyBackgroundToClipboard(item as FullBackgroundDomain);
			case "feats": return copyFeatToClipboard(item as FullFeatDomain);
			case "races": return copyRaceToClipboard(item as FullRaceDomain);
			default: return Promise.resolve();
		}
	}
</script>

<div class="redesigned-full-item" bind:this={container}>
	{#if validationError}<p class="error" role="alert">{validationError}</p>{/if}
	{#if panelKey === "bestiary"}
		{#if currentItem.origin === "pack" && !editing}
			{#if renderedStatblock}<FullStatblock statblock={renderedStatblock} onCopyStatblock={copyFullItem} onCopyText={showCopyNotice} onCopySpellLink={entityLinkHandler} onEntityLinkClick={entityLinkHandler} onImageRequested={imageResolver} onSendImageToOwlbear={owlbearIntegrationEnabled && uiEventListener.onOwlbearPreviewRequested ? sendImageToOwlbear : undefined} {theme} />{/if}
		{:else}
			<FullStatblock bind:statblock={draft as FullStatblockViewModel} onCopyStatblock={copyFullItem} onCopyText={showCopyNotice} onCopySpellLink={entityLinkHandler} onEntityLinkClick={entityLinkHandler} onPasteAction={pasteAction} onImageRequested={imageResolver} onSendImageToOwlbear={owlbearIntegrationEnabled && uiEventListener.onOwlbearPreviewRequested ? sendImageToOwlbear : undefined} editable={editing} {theme} />
			{#if editing && currentItem.origin === "pack"}<PackMonsterListsEditor bind:lists={monsterLists} onChange={(key) => changedMonsterLists.add(key)} />{/if}
		{/if}
	{:else if panelKey === "spellbook"}
		<FullSpell bind:spell={draft as FullSpellViewModel} onCopySpell={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} editable={editing} packReferences={currentItem.origin === "pack"} packMarkdown={currentItem.origin === "pack"} {theme} />
	{:else if panelKey === "arsenal"}
		<FullWeapon bind:weapon={draft as FullWeaponViewModel} onCopyWeapon={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} resolvePropertyUrl={currentItem.origin === "pack" ? undefined : findWeaponPropertyUrl} packCatalog={currentItem.origin === "pack"} packMarkdown={currentItem.origin === "pack"} editable={editing} {theme} />
		{#if !editing && currentItem.origin === "pack" && currentItem.mastery2024 !== undefined}<p>Мастерство 2024: {currentItem.mastery2024}</p>{/if}
	{:else if panelKey === "armory"}
		<FullArmor bind:armor={draft as FullArmorViewModel} onCopyArmor={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} editable={editing} packMarkdown={currentItem.origin === "pack"} {theme} />
	{:else if panelKey === "equipment"}
		<FullEquipment bind:equipment={draft as FullEquipmentViewModel} onCopyEquipment={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} editable={editing} packCatalog={currentItem.origin === "pack"} packMarkdown={currentItem.origin === "pack"} {theme} />
	{:else if panelKey === "artifactory"}
		<FullArtifact bind:artifact={draft as FullArtifactViewModel} onCopyArtifact={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} onImageRequested={imageResolver} editable={editing} packMarkdown={currentItem.origin === "pack"} {theme} />
	{:else if panelKey === "feats"}
		<FullFeat bind:feat={draft as FullFeatViewModel} onCopyFeat={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} editable={editing} packMarkdown={currentItem.origin === "pack"} {theme} />
	{:else if panelKey === "backgrounds"}
		<FullBackground bind:background={draft as FullBackgroundViewModel} onCopyBackground={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} editable={editing} packMarkdown={currentItem.origin === "pack"} {theme} />
		{#if editing && currentItem.origin === "pack"}<PackBackgroundTablesEditor bind:tables={(draft as FullBackgroundViewModel).personalizationTables} />{/if}
	{:else if panelKey === "races"}
		<FullRace bind:race={draft as FullRaceViewModel} onCopyRace={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} onImageRequested={imageResolver} editable={editing} packMarkdown={currentItem.origin === "pack"} {theme} />
		{#if editing && currentItem.origin === "pack"}
			<div class="pack-source-fields">
				<label>ID родительской расы <input aria-label="ID родительской расы" value={packRaceParent ?? ""} oninput={(event) => { packRaceParent = event.currentTarget.value || undefined; }} /></label>
				<label>ID изображения <input aria-label="ID изображения расы" value={packRaceImage ?? ""} oninput={(event) => { packRaceImage = event.currentTarget.value || undefined; }} /></label>
				<PackRaceFieldsEditor bind:race={draft as FullRaceViewModel} />
			</div>
		{/if}
	{:else if panelKey === "classes"}
		<FullClass characterClass={draft as FullClassViewModel} onCopyClass={copyFullItem} onCopyText={showCopyNotice} onEntityLinkClick={entityLinkHandler} onImageRequested={imageResolver} packMarkdown={currentItem.origin === "pack"} {theme} />
		{#if editing && currentItem.origin === "pack"}
			<div class="pack-source-fields">
				<label>Русское название <input aria-label="Русское название" bind:value={(draft as FullClassViewModel).russianName} /></label>
				<label>Английское название <input aria-label="Английское название" bind:value={(draft as FullClassViewModel).englishName} /></label>
				<label>Полный ID <input aria-label="Полный ID" bind:value={(draft as FullClassViewModel).entityLink} /></label>
				<label>Кость хитов <input aria-label="Кость хитов" bind:value={(draft as FullClassViewModel).dice} /></label>
				<label><input type="checkbox" bind:checked={(draft as FullClassViewModel).isArchetype} disabled={Boolean(currentItem.url)} /> Подкласс</label>
				{#if (draft as FullClassViewModel).isArchetype}
					<label>ID родительского класса <input aria-label="ID родительского класса" value={(draft as FullClassViewModel).parentClassUrl ?? ""} oninput={(event) => { (draft as FullClassViewModel).parentClassUrl = event.currentTarget.value || undefined; }} /></label>
					<label><input type="checkbox" checked={(draft as FullClassViewModel).archetypeType !== undefined} onchange={(event) => { (draft as FullClassViewModel).archetypeType = event.currentTarget.checked ? { name: "", order: 0 } : undefined; }} /> Тип архетипа указан</label>
					{#if (draft as FullClassViewModel).archetypeType}
						<label>Тип архетипа <input aria-label="Тип архетипа" bind:value={(draft as FullClassViewModel).archetypeType!.name} /></label>
						<label>Порядок архетипа <input type="number" aria-label="Порядок архетипа" bind:value={(draft as FullClassViewModel).archetypeType!.order} /></label>
					{/if}
				{/if}
				<label><input type="checkbox" checked={(draft as FullClassViewModel).associatedContent !== undefined} onchange={(event) => { (draft as FullClassViewModel).associatedContent = event.currentTarget.checked ? { html: "" } : undefined; }} /> Содержимое указано</label>
				{#if (draft as FullClassViewModel).associatedContent}<label>Содержимое <textarea aria-label="Содержимое класса" bind:value={(draft as FullClassViewModel).associatedContent!.html}></textarea></label>{/if}
				<PackClassProgressionEditor bind:progression={(draft as FullClassViewModel).progression} />
			</div>
		{/if}
	{/if}
	{#if !editing && currentItem.origin === "pack"}
		{#if panelKey === "races"}
			{#each currentItem.skills ?? [] as skill}<section><strong>{skill.name}</strong><PackMarkdown markdown={skill.description} {uiEventListener} /></section>{/each}
			<PackMarkdown markdown={currentItem.description} {uiEventListener} />
			{#each currentItem.additionalSections ?? [] as section}<section><strong>{section.title}</strong><PackMarkdown markdown={section.html} {uiEventListener} /></section>{/each}
		{/if}
		{#if ["spellbook", "arsenal", "armory", "equipment", "artifactory", "feats"].includes(panelKey) && currentItem.description}
			<PackMarkdown markdown={currentItem.description} {uiEventListener} />
		{/if}
		{#if panelKey === "spellbook" && currentItem.upper}<PackMarkdown markdown={currentItem.upper} {uiEventListener} />{/if}
		{#if panelKey === "arsenal" && currentItem.special}<PackMarkdown markdown={currentItem.special} {uiEventListener} />{/if}
		{#if panelKey === "arsenal"}
			{#each currentItem.properties ?? [] as property}
				{#if property.description}<div><strong>{property.name}</strong><PackMarkdown markdown={property.description} {uiEventListener} /></div>{/if}
			{/each}
		{/if}
		{#if panelKey === "classes" && currentItem.associatedHtml}<PackMarkdown markdown={currentItem.associatedHtml} {uiEventListener} />{/if}
		{#if panelKey === "backgrounds"}
			{#if currentItem.startGold === 0}<p>Стартовое золото: 0</p>{/if}
			{#if currentItem.skills?.length}<div>Навыки: {currentItem.skills.join(", ")}</div>{/if}
			{#if currentItem.toolOwnership}<div><strong>Инструменты</strong><PackMarkdown markdown={currentItem.toolOwnership} {uiEventListener} /></div>{/if}
			{#each currentItem.equipments ?? [] as equipment}<PackMarkdown markdown={equipment} {uiEventListener} />{/each}
			{#if currentItem.associatedHtml || currentItem.description}<PackMarkdown markdown={currentItem.associatedHtml || currentItem.description} {uiEventListener} />{/if}
			{#if currentItem.skillName || currentItem.skillDescription}<div><strong>{currentItem.skillName}</strong><PackMarkdown markdown={currentItem.skillDescription ?? ""} {uiEventListener} /></div>{/if}
			{#if currentItem.personalization}<PackMarkdown markdown={currentItem.personalization} {uiEventListener} />{/if}
			{#each currentItem.personalizationTables ?? [] as table}
				<section><h3>{table.name}</h3>{#if table.formula}<p>{table.formula}</p>{/if}<table>
					<thead><tr>{#each table.thead as header}<th><PackMarkdown markdown={header} {uiEventListener} /></th>{/each}</tr></thead>
					<tbody>{#each table.tbody as row}<tr>{#each row as cell}<td><PackMarkdown markdown={cell} {uiEventListener} /></td>{/each}</tr>{/each}</tbody>
				</table></section>
			{/each}
		{/if}
	{/if}
	{#if editing && currentItem.origin === "pack" && "source" in draft && draft.source}
		<div class="pack-source-fields">
			{#if panelKey === "classes"}<label>Код источника <input bind:value={draft.source.shortName} aria-label="Код источника" /></label>{/if}
			<label>Название источника <input bind:value={draft.source.name} aria-label="Название источника" /></label>
			<label>Название группы источника <input bind:value={draft.source.group.name} aria-label="Название группы источника" /></label>
			<label>Код группы источника <input bind:value={draft.source.group.shortName} aria-label="Код группы источника" /></label>
			<label><input type="checkbox" checked={packSourcePages !== undefined} onchange={(event) => { packSourcePages = event.currentTarget.checked ? "" : undefined; }} /> Страницы указаны</label>
			{#if packSourcePages !== undefined}<label>Страницы <input aria-label="Страницы источника" bind:value={packSourcePages} /></label>{/if}
			<label>Источник homebrew
				<select aria-label="Источник homebrew" value={draft.source.homebrew === undefined ? "unset" : String(draft.source.homebrew)} onchange={(event) => { if ("source" in draft && draft.source) draft.source.homebrew = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}>
					<option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
				</select>
			</label>
			{#if panelKey === "feats" || panelKey === "equipment" || panelKey === "arsenal" || panelKey === "backgrounds"}
				<label>Карточка homebrew
					<select aria-label="Карточка homebrew" value={(draft as FullFeatViewModel | FullEquipmentViewModel | FullWeaponViewModel | FullBackgroundViewModel).homebrew === undefined ? "unset" : String((draft as FullFeatViewModel | FullEquipmentViewModel | FullWeaponViewModel | FullBackgroundViewModel).homebrew)} onchange={(event) => { (draft as FullFeatViewModel | FullEquipmentViewModel | FullWeaponViewModel | FullBackgroundViewModel).homebrew = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}>
						<option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
					</select>
				</label>
			{/if}
			{#if panelKey === "backgrounds"}
				<label>Основное описание <textarea aria-label="Основное описание предыстории" bind:value={(draft as FullBackgroundViewModel).description.html}></textarea></label>
				<label><input type="checkbox" checked={(draft as FullBackgroundViewModel).associatedHtml !== undefined} onchange={(event) => { (draft as FullBackgroundViewModel).associatedHtml = event.currentTarget.checked ? { html: "" } : undefined; }} /> Дополнительное описание указано</label>
				{#if (draft as FullBackgroundViewModel).associatedHtml !== undefined}<label>Дополнительное описание <textarea aria-label="Дополнительное описание" bind:value={(draft as FullBackgroundViewModel).associatedHtml!.html}></textarea></label>{/if}
				<label><input type="checkbox" checked={(draft as FullBackgroundViewModel).skillDescription !== undefined} onchange={(event) => { (draft as FullBackgroundViewModel).skillDescription = event.currentTarget.checked ? { html: "" } : undefined; }} /> Описание особенности указано</label>
				<label><input type="checkbox" checked={(draft as FullBackgroundViewModel).personalization !== undefined} onchange={(event) => { (draft as FullBackgroundViewModel).personalization = event.currentTarget.checked ? { html: "" } : undefined; }} /> Персонализация указана</label>
				<div>Навыки</div>
				{#each (draft as FullBackgroundViewModel).skills as skill, index}
					<label>Навык {index + 1} <input aria-label={`Навык ${index + 1}`} value={skill} oninput={(event) => { (draft as FullBackgroundViewModel).skills[index] = event.currentTarget.value; }} /><button type="button" onclick={() => { (draft as FullBackgroundViewModel).skills.splice(index, 1); }}>Удалить</button></label>
					<button type="button" aria-label={`Переместить навык ${index + 1} вверх`} disabled={index === 0} onclick={() => moveList((draft as FullBackgroundViewModel).skills, index, index - 1)}>↑</button>
					<button type="button" aria-label={`Переместить навык ${index + 1} вниз`} disabled={index === (draft as FullBackgroundViewModel).skills.length - 1} onclick={() => moveList((draft as FullBackgroundViewModel).skills, index, index + 1)}>↓</button>
				{/each}
				<button type="button" onclick={() => { (draft as FullBackgroundViewModel).skills.push(""); }}>Добавить навык</button>
				<div>Снаряжение</div>
				{#each (draft as FullBackgroundViewModel).equipments as equipment, index}
					<label>Снаряжение {index + 1} <textarea aria-label={`Снаряжение ${index + 1}`} bind:value={equipment.html}></textarea><button type="button" onclick={() => { (draft as FullBackgroundViewModel).equipments.splice(index, 1); }}>Удалить</button></label>
					<button type="button" aria-label={`Переместить снаряжение ${index + 1} вверх`} disabled={index === 0} onclick={() => moveList((draft as FullBackgroundViewModel).equipments, index, index - 1)}>↑</button>
					<button type="button" aria-label={`Переместить снаряжение ${index + 1} вниз`} disabled={index === (draft as FullBackgroundViewModel).equipments.length - 1} onclick={() => moveList((draft as FullBackgroundViewModel).equipments, index, index + 1)}>↓</button>
				{/each}
				<button type="button" onclick={() => { (draft as FullBackgroundViewModel).equipments.push({ html: "" }); }}>Добавить снаряжение</button>
			{/if}
			{#if panelKey === "spellbook"}
				{#each [{ key: "verbal", label: "Вербальный компонент" }, { key: "somatic", label: "Соматический компонент" }] as component (component.key)}
					{@const key = component.key as "verbal" | "somatic"}
					<label>{component.label}
						<select aria-label={component.label} value={(draft as FullSpellViewModel).components[key] === undefined ? "unset" : String((draft as FullSpellViewModel).components[key])} onchange={(event) => { (draft as FullSpellViewModel).components[key] = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}>
							<option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
						</select>
					</label>
				{/each}
				{#each [{ key: "concentration", label: "Концентрация" }, { key: "ritual", label: "Ритуал" }] as option (option.key)}
					{@const key = option.key as "concentration" | "ritual"}
					<label>{option.label}
						<select aria-label={option.label} value={(draft as FullSpellViewModel)[key] === undefined ? "unset" : String((draft as FullSpellViewModel)[key])} onchange={(event) => { (draft as FullSpellViewModel)[key] = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}>
							<option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
						</select>
					</label>
				{/each}
				<label><input type="checkbox" checked={(draft as FullSpellViewModel).additionalType !== undefined} onchange={(event) => { (draft as FullSpellViewModel).additionalType = event.currentTarget.checked ? "" : undefined; }} /> Дополнительный тип указан</label>
				{#if (draft as FullSpellViewModel).additionalType !== undefined}<label>Дополнительный тип <input aria-label="Дополнительный тип" bind:value={(draft as FullSpellViewModel).additionalType} /></label>{/if}
				<label><input type="checkbox" checked={(draft as FullSpellViewModel).higherLevels !== undefined} onchange={(event) => { (draft as FullSpellViewModel).higherLevels = event.currentTarget.checked ? { html: "" } : undefined; }} /> Усиление указано</label>
				<label><input type="checkbox" checked={(draft as FullSpellViewModel).classes !== undefined} onchange={(event) => { (draft as FullSpellViewModel).classes = event.currentTarget.checked ? [] : undefined; }} /> Список классов указан</label>
				<label><input type="checkbox" checked={(draft as FullSpellViewModel).subclasses !== undefined} onchange={(event) => { (draft as FullSpellViewModel).subclasses = event.currentTarget.checked ? [] : undefined; }} /> Список подклассов указан</label>
			{/if}
			{#if panelKey === "artifactory"}
            <PackArtifactDetailsEditor bind:detailType={(draft as FullArtifactViewModel).detailType} bind:detailCustomization={(draft as FullArtifactViewModel).detailCustomization} />
        {/if}
		{#if panelKey === "equipment"}
				<label><input type="checkbox" checked={(draft as FullEquipmentViewModel).price !== undefined} onchange={(event) => { (draft as FullEquipmentViewModel).price = event.currentTarget.checked ? "" : undefined; }} /> Стоимость указана</label>
				{#if (draft as FullEquipmentViewModel).price !== undefined}
					<label>Стоимость <input aria-label="Стоимость снаряжения" value={(draft as FullEquipmentViewModel).price} oninput={(event) => { (draft as FullEquipmentViewModel).price = event.currentTarget.value; }} /></label>
				{/if}
				<label><input type="checkbox" checked={(draft as FullEquipmentViewModel).weight !== undefined} onchange={(event) => { (draft as FullEquipmentViewModel).weight = event.currentTarget.checked ? 0 : undefined; }} /> Вес указан</label>
				{#if (draft as FullEquipmentViewModel).weight !== undefined}
					<label>Вес <input type="number" aria-label="Вес снаряжения" value={(draft as FullEquipmentViewModel).weight} onchange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value)) (draft as FullEquipmentViewModel).weight = value; }} /></label>
				{/if}
				<div>Категории</div>
				{#each (draft as FullEquipmentViewModel).categories as category, index}
					<label>Категория {index + 1} <input aria-label={`Категория ${index + 1}`} value={category} oninput={(event) => { (draft as FullEquipmentViewModel).categories[index] = event.currentTarget.value; }} /><button type="button" onclick={() => { (draft as FullEquipmentViewModel).categories.splice(index, 1); }}>Удалить</button></label>
					<button type="button" aria-label={`Переместить категорию ${index + 1} вверх`} disabled={index === 0} onclick={() => moveList((draft as FullEquipmentViewModel).categories, index, index - 1)}>↑</button>
					<button type="button" aria-label={`Переместить категорию ${index + 1} вниз`} disabled={index === (draft as FullEquipmentViewModel).categories.length - 1} onclick={() => moveList((draft as FullEquipmentViewModel).categories, index, index + 1)}>↓</button>
				{/each}
				<button type="button" onclick={() => { (draft as FullEquipmentViewModel).categories.push(""); }}>Добавить категорию</button>
			{/if}
			{#if panelKey === "arsenal" || panelKey === "armory"}
				<label><input type="checkbox" checked={packTypeOrder !== undefined} onchange={(event) => { packTypeOrder = event.currentTarget.checked ? 0 : undefined; }} /> Порядок типа указан</label>
				{#if packTypeOrder !== undefined}<label>Порядок типа <input type="number" aria-label="Порядок типа" bind:value={packTypeOrder} /></label>{/if}
			{/if}
			{#if panelKey === "armory"}
				<label>Помеха скрытности
					<select aria-label="Помеха скрытности" value={(draft as FullArmorViewModel).stealthDisadvantage === undefined ? "unset" : String((draft as FullArmorViewModel).stealthDisadvantage)} onchange={(event) => { (draft as FullArmorViewModel).stealthDisadvantage = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}>
						<option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option>
					</select>
				</label>
				<label><input type="checkbox" checked={(draft as FullArmorViewModel).strengthRequirement !== undefined} onchange={(event) => { (draft as FullArmorViewModel).strengthRequirement = event.currentTarget.checked ? 0 : undefined; }} /> Требование силы указано</label>
				{#if (draft as FullArmorViewModel).strengthRequirement !== undefined}<label>Требование силы <input type="number" aria-label="Требование силы" bind:value={(draft as FullArmorViewModel).strengthRequirement} /></label>{/if}
			{/if}
			{#if panelKey === "arsenal"}
				{#if currentItem.packRuleset === "2024"}
					<label><input type="checkbox" checked={packMastery !== undefined} onchange={(event) => { packMastery = event.currentTarget.checked ? "" : undefined; }} /> Свойство мастерства 2024 указано</label>
					{#if packMastery !== undefined}<label>Мастерство 2024 <input aria-label="Мастерство 2024" bind:value={packMastery} /></label>{/if}
				{/if}
				{#each (draft as FullWeaponViewModel).properties as property, index}
					<fieldset>
						<legend>Свойство {index + 1}: {property.name}</legend>
						<label>ID свойства <input aria-label={`ID свойства ${index + 1}`} value={property.url ?? ""} oninput={(event) => { property.url = event.currentTarget.value; }} placeholder="packId:localId" /></label>
						<label><input type="checkbox" checked={property.distance !== undefined} onchange={(event) => { property.distance = event.currentTarget.checked ? "" : undefined; }} /> Дистанция указана</label>
						{#if property.distance !== undefined}<label>Дистанция <input aria-label={`Дистанция свойства ${index + 1}`} bind:value={property.distance} /></label>{/if}
						<label>Описание <textarea aria-label={`Описание свойства ${index + 1}`} value={property.description?.html ?? ""} oninput={(event) => { property.description = { html: event.currentTarget.value }; }}></textarea></label>
						<button type="button" aria-label={`Переместить свойство ${index + 1} вверх`} disabled={index === 0} onclick={() => moveList((draft as FullWeaponViewModel).properties, index, index - 1)}>↑</button>
						<button type="button" aria-label={`Переместить свойство ${index + 1} вниз`} disabled={index === (draft as FullWeaponViewModel).properties.length - 1} onclick={() => moveList((draft as FullWeaponViewModel).properties, index, index + 1)}>↓</button>
						<button type="button" onclick={() => { (draft as FullWeaponViewModel).properties.splice(index, 1); }}>Удалить свойство</button>
					</fieldset>
				{/each}
			{/if}
		</div>
	{/if}
</div>

<style>
	.redesigned-full-item { display: grid; gap: 10px; padding: 8px; }
	.redesigned-full-item :global(input::placeholder),
	.redesigned-full-item :global(textarea::placeholder) { color: currentcolor !important; opacity: 0.65 !important; }
	.error { color: var(--text-error); margin: 0; }
	.pack-source-fields { display: grid; gap: 6px; }
	.pack-source-fields label { display: flex; justify-content: space-between; gap: 8px; }
</style>
