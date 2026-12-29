<script lang="ts">
	import DmScreenGroupUi from "../screen/DmScreenGroupUi.svelte";
	import { type DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
	import DmScreenItemUi from "../screen/DmScreenItemUi.svelte";
	import UiSearchToolbar from "../uikit/organisms/UiSearchToolbar.svelte";
	import UiEmptyState from "../uikit/organisms/UiEmptyState.svelte";
	import HtmlBlock from "../uikit/HtmlBlock.svelte";
	import PackMarkdown from "../uikit/PackMarkdown.svelte";
	import { TextBlock } from "@dnd-dm-tools/design-system";
	import { theme as appTheme, Theme } from "src/ui/theme";
	import { copyDmScreenItem } from "src/data/clipboard";
	import { PluginNotice as Notice } from "src/ui/PluginNotice";
	import { onMount } from "svelte";
	import type { FavoriteAccess } from "src/domain/repositories/Repository";

    // ---- Props ----
    let { item, children, uiEventListener, getFilteredItems, getChildrenCount, getChildren, getFullItem, favorites, getFavoriteArticles, subscribeCatalog, getRoots, saveItem, createItem, deleteItem } = $props<{
		item?: DmScreenItem;
		children: DmScreenItem[];
		uiEventListener: any;
		getFilteredItems: (name: string) => Promise<DmScreenItem[]>;
		getChildrenCount: (item: DmScreenItem) => Promise<number>;
		getChildren: (item: DmScreenItem) => Promise<DmScreenItem[]>;
		getFullItem: (item: DmScreenItem) => Promise<DmScreenItem | null>;
		favorites?: FavoriteAccess;
		getFavoriteArticles?: () => Promise<DmScreenItem[]>;
		subscribeCatalog?: (listener: (url: string) => void) => () => void;
		getRoots?: () => Promise<DmScreenItem[]>;
		saveItem: (item: DmScreenItem, originalUrl?: string) => Promise<{ok: boolean; message?: string}>;
		createItem: () => DmScreenItem | undefined;
		deleteItem: (id: string) => Promise<boolean>;
	}>();
    const dsTheme: "dark" | "light" = $derived($appTheme === Theme.Dark ? "dark" : "light");

    // ---- State ----
    function getInitialItem() {
        return item;
    }

    function getInitialChildren() {
        return getInitialItem() ? [] : children;
    }

    let itemsStack: DmScreenItem[] = $state(getInitialItem() ? [getInitialItem()] : []);
    let currentItem: DmScreenItem | undefined = $state(getInitialItem() ? getInitialItem() : undefined);
    let currentChildren: DmScreenItem[] = $state(getInitialChildren());
    let searchBarValue: string = $state('');
    
    let filteredItems: DmScreenItem[] = $state([]);
	let favoriteUrls = $state<Set<string>>(new Set());
	let favoriteArticles = $state<DmScreenItem[]>([]);
	let favoriteBusy = $state(false);
	let editing = $state(false);
	let draft = $state<DmScreenItem & {packKind?: string; conditionCode?: string}>();
	let editError = $state("");

	onMount(() => {
		void reloadFavorites();
		return subscribeCatalog?.(() => { void refreshCatalog(); });
	});

	async function refreshCatalog() {
		if (editing) return;
		children = await getRoots?.() ?? children;
		if (currentItem) {
			currentItem = await getFullItem(currentItem) ?? undefined;
			if (currentItem) itemsStack[itemsStack.length - 1] = currentItem;
			else itemsStack = [];
			currentChildren = currentItem ? await getChildren(currentItem) : children;
		} else currentChildren = children;
		await filterItems();
		await reloadFavorites();
	}

	async function reloadFavorites() {
		const nextUrls = new Set<string>(favorites?.listUrls("dm-screen") ?? []);
		const nextArticles = await getFavoriteArticles?.() ?? [];
		favoriteUrls = nextUrls;
		favoriteArticles = nextArticles;
	}

	async function toggleFavorite() {
		if (!currentItem?.url || !currentItem.description || currentChildren.length > 0 || !favorites || favoriteBusy) return;
		favoriteBusy = true;
		try {
			const nextFavorite = !favoriteUrls.has(currentItem.url);
			await favorites.set("dm-screen", currentItem.url, nextFavorite);
			const nextUrls = new Set(favoriteUrls);
			if (nextFavorite) nextUrls.add(currentItem.url);
			else nextUrls.delete(currentItem.url);
			favoriteUrls = nextUrls;
			favoriteArticles = await getFavoriteArticles?.() ?? [];
		} catch (error) {
			console.error("Failed to update DM screen favorite:", error);
			new Notice("Не удалось изменить избранное.");
		} finally {
			favoriteBusy = false;
		}
	}

    function copyCurrentItem() {
        if (currentItem) void copyDmScreenItem(currentItem);
    }

    async function filterItems() {
        if (searchBarValue.length === 0) {
            filteredItems = [];
            return 
        }

        filteredItems = await getFilteredItems(searchBarValue);
    }

    // ---- Event Handlers ----
    async function onSearchBarBackClick() {
        if (itemsStack.length > 0) {
            itemsStack.pop();
            const lastItem = itemsStack.last();
            currentChildren = lastItem ? await getChildren(lastItem) : children;
            currentItem = lastItem;
			if (!lastItem) void reloadFavorites();
        }
    }

    function onSearchBarValueChanged(value: string) {
        searchBarValue = value;
        filterItems();
    }

    const onItemClick = (item: DmScreenItem) => async () => {
        currentItem = item;
        const loadedItem = await getFullItem(item);
		currentItem = loadedItem ?? undefined;
		if (!currentItem) { await refreshCatalog(); return; }
        if (currentItem) {
            itemsStack.push(currentItem);
        }
        const childrenCount = await getChildrenCount(item);
        if (childrenCount > 0) {
            currentChildren = await getChildren(item);
        } else {
            currentChildren = [];
        }
    }

	function beginEdit() {
		if (!currentItem) return;
		draft = structuredClone($state.snapshot(currentItem));
		editing = true; editError = "";
	}
	function beginCreate() {
		const created = createItem();
		if (!created) return;
		currentItem = created; itemsStack.push(created); currentChildren = [];
		beginEdit();
	}
	async function saveDraft() {
		if (!draft) return;
		const result = await saveItem($state.snapshot(draft), currentItem?.url || undefined);
		if (!result.ok) { editError = result.message ?? "Не удалось сохранить карточку."; return; }
		const saved = await getFullItem(draft) ?? draft;
		currentItem = saved;
		itemsStack[itemsStack.length - 1] = saved;
		editing = false; await refreshCatalog();
	}
	async function removeCurrent() {
		if (!currentItem?.url) return;
		const id = currentItem.url;
		if (!await deleteItem(id)) { new Notice("Не удалось удалить карточку: проверьте ссылки на неё."); return; }
		itemsStack = itemsStack.filter(entry => entry.url !== id);
		currentItem = itemsStack.at(-1);
		await refreshCatalog();
	}

    // ---- Private utils ----
    function groupedChildren(): Array<{ subgroupName: string, group: DmScreenItem[] }> {
        const map = new Map<string, DmScreenItem[]>();
        if (currentChildren) {
            for (const child of currentChildren) {
                if (!map.has(child.group || '')) {
                    map.set(child.group || '', []);
                }
                map.get(child.group || '')!.push(child);
            }
        }
        const result: Array<{ subgroupName: string, group: DmScreenItem[] }> = [];         
        for (const [subgroupName, group] of map.entries()) {
            result.push({ subgroupName, group });
        }
        return result;
    }
</script>

<div class="side-panel-container redesigned" data-theme={dsTheme}>
    <UiSearchToolbar
        onbackclick={itemsStack.length > 0 ? onSearchBarBackClick : undefined}
        onvaluechange={onSearchBarValueChanged}
        isvaluechangable={() => !currentItem}
        onclearclick={undefined}
        onfiltersclick={undefined}
        onaddclick={!currentItem ? beginCreate : undefined}
		oneditclick={currentItem && !editing ? beginEdit : undefined}
		onsaveclick={editing ? saveDraft : undefined}
		oncancelclick={editing ? () => { editing = false; void refreshCatalog(); } : undefined}
		ondeleteclick={!editing && currentItem?.origin === "pack" ? removeCurrent : undefined}
        oncopyclick={currentItem && currentChildren.length === 0 && currentItem.description ? copyCurrentItem : undefined}
		onfavoriteclick={favorites && currentItem?.description && currentChildren.length === 0 ? toggleFavorite : undefined}
		isfavorite={Boolean(currentItem?.url && favoriteUrls.has(currentItem.url))}
		{favoriteBusy}
    />
    <div class="side-panel-spacer"></div>
    <div class="side-panel-content">
        {#if editing && draft}
			<div class="content">
				{#if editError}<p role="alert">{editError}</p>{/if}
				<label>ID <input bind:value={draft.url} aria-label="ID" /></label>
				<label>Тип <select bind:value={draft.packKind} aria-label="Тип" disabled={Boolean(currentItem?.url)}><option value="rule-group">Раздел</option><option value="rule">Правило</option><option value="condition">Состояние</option></select></label>
				<label>Название <input bind:value={draft.name.rus} aria-label="Название" /></label>
				<label>English name <input bind:value={draft.name.eng} aria-label="English name" /></label>
				<label>Источник <input bind:value={draft.source.name} aria-label="Название источника" /></label>
				<label>Код источника <input bind:value={draft.source.shortName} aria-label="Код источника" /></label>
				<label>Группа источника <input bind:value={draft.source.group.name} aria-label="Группа источника" /></label>
				<label>Код группы источника <input bind:value={draft.source.group.shortName} aria-label="Код группы источника" /></label>
				<label><input type="checkbox" checked={draft.source.pages !== undefined} onchange={(event) => { if (draft) draft.source.pages = event.currentTarget.checked ? "" : undefined; }} /> Страницы указаны</label>
				{#if draft.source.pages !== undefined}<label>Страницы <input bind:value={draft.source.pages} aria-label="Страницы источника" /></label>{/if}
				<label>Источник homebrew <select aria-label="Источник homebrew" value={draft.source.homebrew === undefined ? "unset" : String(draft.source.homebrew)} onchange={(event) => { if (draft) draft.source.homebrew = event.currentTarget.value === "unset" ? undefined : event.currentTarget.value === "true"; }}><option value="unset">Не указано</option><option value="true">Да</option><option value="false">Нет</option></select></label>
				<label>Порядок <input type="number" bind:value={draft.order} aria-label="Порядок" /></label>
				<label>Родитель <input bind:value={draft.parentUrl} aria-label="Родитель" placeholder="packId:localId" /></label>
				<label>Группа <input bind:value={draft.group} aria-label="Группа" /></label>
				<label>Значок <input bind:value={draft.icon} aria-label="Значок" /></label>
				<label>Описание <textarea bind:value={draft.description} aria-label="Описание"></textarea></label>
				{#if draft.packKind === "condition"}<label>Код <input bind:value={draft.conditionCode} aria-label="Код" /></label>{/if}
			</div>
        {:else if currentChildren.length === 0 && currentItem?.description}
            <DmScreenItemUi
                currentItem={currentItem}
                uiEventListener={uiEventListener}
                theme={dsTheme}
                sectionName={itemsStack.length > 1 ? itemsStack.at(-2)?.name.rus : currentItem.group}
            />
        {:else if !currentItem && searchBarValue.length > 0}
            {#if filteredItems.length === 0}
                <UiEmptyState title="Результаты поиска" message="Ничего не найдено" />
            {:else}
				{#if filteredItems.some((entry) => favoriteUrls.has(entry.url))}
					<TextBlock title="Избранное" theme={dsTheme} />
					<div class="content dm-screen-grid redesigned">
						{#each filteredItems.filter((entry) => favoriteUrls.has(entry.url)) as favoriteItem (favoriteItem.url)}
							<DmScreenGroupUi icon={favoriteItem.icon} name={favoriteItem.name} source={favoriteItem.source.shortName} onclick={onItemClick(favoriteItem)} theme={dsTheme} favorite />
						{/each}
					</div>
				{/if}
                <div class="content dm-screen-grid redesigned">
                    {#each filteredItems as item}
                        <DmScreenGroupUi
                            icon={item.icon}
                            name={item.name}
                            source={item.source.shortName}
                            onclick={onItemClick(item)}
                            theme={dsTheme}
                            favorite={favoriteUrls.has(item.url)}
                        />
                    {/each}
                </div>
            {/if}
        {:else}
            {#if currentItem}
                <header class="dm-screen-section-header redesigned-header">
                    <TextBlock title={currentItem.name.rus} theme={dsTheme} />
                    {#if currentItem.description}
                        <div class="dm-screen-section-description">
							{#if currentItem.origin === "pack"}<PackMarkdown markdown={currentItem.description} {uiEventListener} />{:else}<HtmlBlock htmlContent={currentItem.description} {uiEventListener} />{/if}
                        </div>
                    {/if}
                </header>
            {/if}
            <div class="dm-screen-browser">
				{#if !currentItem && favoriteArticles.length > 0}
					<TextBlock title="Избранное" theme={dsTheme} />
					<div class="content dm-screen-grid redesigned">
						{#each favoriteArticles as favoriteItem (favoriteItem.url)}
							<DmScreenGroupUi icon={favoriteItem.icon} name={favoriteItem.name} source={favoriteItem.source.shortName} onclick={onItemClick(favoriteItem)} theme={dsTheme} favorite />
						{/each}
					</div>
				{/if}
                {#each (groupedChildren()) as childGroup}
                    {#if childGroup.subgroupName}
                        <TextBlock title={childGroup.subgroupName} theme={dsTheme} />
                    {/if}
                    <div class="content dm-screen-grid redesigned">
                        {#each childGroup.group as group}
                            <DmScreenGroupUi
                                icon={group.icon}
                                name={group.name}
                                source={group.source.shortName}
                                onclick={onItemClick(group)}
                                theme={dsTheme}
                                favorite={favoriteUrls.has(group.url)}
                            />
                        {/each}
                    </div>
                {/each}
            </div>
        {/if}
    </div>
</div>

<style>
    .side-panel-container {
        display: flex;
        flex-direction: column;
        height: 100%;
        overflow: hidden;
    }

    .side-panel-spacer {
        height: 1em;
        flex-shrink: 0;
    }

    .side-panel-content {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
    }

    .content {
        background-color: var(--dnd-ui-surface-base);

        display: grid;
        grid-template-columns: repeat(
            auto-fit,
            minmax(min(20rem, 100%), 1fr)
        );
        gap: var(--dnd-ui-space-4);
    }

    .side-panel-container.redesigned .side-panel-content {
        padding: 0 var(--dnd-ui-space-8) var(--dnd-ui-space-16);
        background: var(--dnd-ui-surface-base);
        color: var(--dnd-ui-text-primary);
    }

    .dm-screen-grid.redesigned {
        grid-template-columns: repeat(auto-fit, minmax(min(17rem, 100%), 1fr));
        gap: var(--dnd-ui-space-8);
        padding: var(--dnd-ui-space-8) 0;
        background: transparent;
    }

    .dm-screen-browser { display: grid; gap: var(--dnd-ui-space-8); }
    .dm-screen-section-header {
        margin: var(--dnd-ui-space-16) 0 var(--dnd-ui-space-8);
    }
    .dm-screen-section-description { margin-top: var(--dnd-ui-space-8); color: var(--dnd-ui-text-secondary); line-height: 1.5; }
    .dm-screen-section-description :global(p) { margin: 0; }
    .side-panel-container.redesigned :global(.empty-state) { padding: 0 var(--dnd-ui-space-8); }
</style>
