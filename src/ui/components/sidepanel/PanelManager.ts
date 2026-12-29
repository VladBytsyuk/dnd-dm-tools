import { addIcon, ItemView, type WorkspaceLeaf } from "obsidian";
import { mount, unmount } from "svelte";
import omniIcon from "logo/dnd-dm-tools-transparent.svg";
import type { BaseItem } from "src/domain/models/common/BaseItem";
import {
	activateOrOpenAssistantPanel,
	createAssistantWorkspaceSnapshot,
	PANEL_KEYS,
	type AssistantWorkspaceState,
	type PanelKey,
} from "src/domain/models/assistant/AssistantWorkspace";
import type DndStatblockPlugin from "src/main";
import OmniPanelUi from "src/ui/layout/omni/OmniPanelUi.svelte";
import type { PanelHost, PanelSearchResult } from "./PanelHost";
import { sortPanelResultsBySearchRelevance } from "./OmniSearchRanking";
import { PanelSessionCache } from "./PanelSessionCache";
import { detachLegacyPanelViews } from "./LegacyPanelViews";
import type { MediaPlaybackService } from "src/data/services/MediaPlaybackService";
import { getContentPackService } from "../content-pack/serviceRegistry";
import { entityIdSchema } from "src/domain/content-pack/schemas";

export const OMNI_VIEW_ID = "dnd-dm-tools-omni";
const OMNI_ICON_ID = "dnd-dm-tools-omni";

function extractSvgContent(svg: string): string {
	const openingTagEnd = svg.indexOf(">") + 1;
	const closingTagStart = svg.lastIndexOf("</svg>");
	const content = openingTagEnd <= 0 || closingTagStart <= openingTagEnd
		? svg
		: svg.slice(openingTagEnd, closingTagStart).trim();
	const viewBox = svg.match(/viewBox="([-\d.]+) ([-\d.]+) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
	if (!viewBox) return content.replace(/stroke="black"/g, 'stroke="currentColor"');

	const [, x, y, width, height] = viewBox;
	return `<g transform="scale(${100 / Number(width)} ${100 / Number(height)}) translate(${-Number(x)} ${-Number(y)})">${content.replace(/stroke="black"/g, 'stroke="currentColor"')}</g>`;
}

export class PanelManager {
	private panels = new Map<PanelKey, PanelHost>();
	private currentItems = new Map<PanelKey, BaseItem>();
	private assistantView: AssistantItemView | null = null;
	private panelSessions = new PanelSessionCache(
		(key, element) => this.mountPanelComponent(key, element),
		(component) => {
			void unmount(component as Record<string, any>);
		},
		(key) => this.panels.get(key)?.onDetach?.(),
	);

	constructor(
		private plugin: DndStatblockPlugin,
		private getPersistedWorkspace: () => AssistantWorkspaceState,
		private persistWorkspace: (workspace: AssistantWorkspaceState) => Promise<void>,
	) {}

	async register(panels: PanelHost[], shouldResetLegacyViews: boolean): Promise<void> {
		addIcon(OMNI_ICON_ID, extractSvgContent(omniIcon));
		for (const panel of panels) {
			if (this.panels.has(panel.getKey())) throw new Error(`Duplicate panel key: ${panel.getKey()}`);
			this.panels.set(panel.getKey(), panel);
		}
		this.plugin.registerView(OMNI_VIEW_ID, (leaf) => {
			this.assistantView = new AssistantItemView(leaf, this);
			return this.assistantView;
		});
		this.plugin.addRibbonIcon(OMNI_ICON_ID, "Помощник ДМа", () => this.openAssistant());
		this.detachLegacyViews();

		if (shouldResetLegacyViews) {
			await this.openAssistant();
		}
	}

	getPanelSummaries() {
		const keys = ["initiative-tracker" as const, ...PANEL_KEYS.filter((key) => key !== "initiative-tracker")];
		return keys.map((key) => this.panels.get(key))
			.filter((panel): panel is PanelHost => panel !== undefined && this.isPanelAvailable(panel.getKey()))
			.map((panel) => ({
				key: panel.getKey(),
				title: panel.getTitle(),
				icon: panel.getRibbonIconName(),
				toolbarVisible: panel.isToolbarVisible?.() !== false,
			}));
	}

	getWorkspace(): AssistantWorkspaceState {
		return this.getPersistedWorkspace();
	}

	getMediaPlayback(): MediaPlaybackService { return this.plugin.getMediaPlayback(); }
	setMusicVolume(volume: number): Promise<void> { return this.plugin.updateMedia((media) => { media.musicVolume = volume; }); }

	private isPanelAvailable(key: PanelKey): boolean {
		return true;
	}

	getVisibleWorkspace(): AssistantWorkspaceState {
		const workspace = createAssistantWorkspaceSnapshot(this.getWorkspace());
		for (const tile of workspace.tiles) {
			const trackerIndex = tile.tabs.indexOf("initiative-tracker");
			if (trackerIndex > 0) {
				tile.tabs.splice(trackerIndex, 1);
				tile.tabs.unshift("initiative-tracker");
			}
		}
		return workspace;
	}

	async openPanel(key: PanelKey): Promise<void> {
		if (!this.panels.has(key) || !this.isPanelAvailable(key)) return;
		this.activateOrOpenPanelTab(key);
		await this.persistWorkspace(this.getWorkspace());
		await this.openAssistant();
		this.assistantView?.refresh();
	}

	async openItem(key: PanelKey, item?: BaseItem): Promise<void> {
		if (!this.isPanelAvailable(key)) return;
		if (item) {
			const panel = this.panels.get(key);
			if (panel?.openItem) {
				if (!(await panel.openItem(item))) return;
			} else {
				this.panelSessions.discard(key);
				this.currentItems.set(key, item);
			}
		}
		await this.openPanel(key);
	}

	async openItemByUrl(key: PanelKey, url: string): Promise<void> {
		if (!this.isPanelAvailable(key)) return;
		const item = await this.panels.get(key)?.resolveItem(url);
		if (item) await this.openItem(key, item);
	}

	async resolveEntity(url: string): Promise<PanelSearchResult | null> {
		if (entityIdSchema.safeParse(url).success) {
			const entity = (await getContentPackService(this.plugin)).getVisible(url)?.entity;
			const panelKey = entity?.kind === "spell" ? "spellbook" : entity?.kind === "feat" ? "feats" : entity?.kind === "equipment" ? "equipment"
				: entity?.kind === "weapon" ? "arsenal" : entity?.kind === "armor" ? "armory" : entity?.kind === "class" || entity?.kind === "subclass" ? "classes"
				: entity?.kind === "monster" ? "bestiary" : entity?.kind === "background" ? "backgrounds"
				: entity?.kind === "magic-item" ? "artifactory" : entity?.kind === "race" || entity?.kind === "subrace" ? "races"
				: entity?.kind === "rule" || entity?.kind === "rule-group" || entity?.kind === "condition" ? "dm-screen" : undefined;
			if (!panelKey) return null;
			const item = await this.panels.get(panelKey)?.resolveItem(url);
			return item ? { panelKey, url: item.url, title: item.name.rus || item.name.eng, subtitle: "", item } : null;
		}
		const prefixes: [string, PanelKey][] = [["/items/magic/", "artifactory"], ["/items/", "equipment"], ["/bestiary/", "bestiary"], ["/spells/", "spellbook"], ["/weapons/", "arsenal"], ["/armors/", "armory"], ["/backgrounds/", "backgrounds"], ["/feats/", "feats"], ["/races/", "races"], ["/classes/", "classes"], ["/screens/", "dm-screen"], ["/character-sheets/", "character-sheets"], ["/track/", "player"], ["/playlist/", "player"], ["/scene/", "adventures"], ["/adventure/", "adventures"]];
		const panelKey = prefixes.find(([prefix]) => url.startsWith(prefix))?.[1];
		if (!panelKey || !this.isPanelAvailable(panelKey)) return null;
		const item = await this.panels.get(panelKey)?.resolveItem(url);
		return item ? { panelKey, url: item.url, title: item.name.rus || item.name.eng, subtitle: "", item } : null;
	}

	async search(query: string): Promise<PanelSearchResult[]> {
		const normalized = query.trim().toLocaleLowerCase("ru-RU");
		if (!normalized) return [];
		const results = await Promise.allSettled(
			Array.from(this.panels.values()).filter((panel) => this.isPanelAvailable(panel.getKey())).map((panel) => panel.search(normalized)),
		);
		const combined = results.flatMap((result) =>
			result.status === "fulfilled" ? result.value : []
		);
		return sortPanelResultsBySearchRelevance(combined, normalized);
	}

	subscribeCatalog(listener: () => void): () => void {
		let active = true;
		let unsubscribe: (() => void) | undefined;
		void getContentPackService(this.plugin).then(service => {
			if (active) unsubscribe = service.subscribe(listener);
		}).catch(console.error);
		return () => { active = false; unsubscribe?.(); };
	}

	async openSearchResult(result: PanelSearchResult): Promise<void> {
		await this.openItemByUrl(result.panelKey, result.url);
	}

	async mountPanel(key: PanelKey, element: Element): Promise<() => void> {
		if (!this.panels.has(key)) return () => {};
		return await this.panelSessions.attach(key, element);
	}

	discardPanel(key: PanelKey): void {
		this.panelSessions.discard(key);
		this.currentItems.delete(key);
	}

	async requestClosePanel(key: PanelKey): Promise<boolean> {
		return await this.panels.get(key)?.onBeforeClose?.() ?? true;
	}

	async closePanel(key: PanelKey): Promise<void> {
		const workspace = this.getWorkspace();
		for (const tile of workspace.tiles) {
			const index = tile.tabs.indexOf(key);
			if (index < 0) continue;
			tile.tabs = tile.tabs.filter((tab) => tab !== key);
			if (tile.activeTab === key) tile.activeTab = tile.tabs[Math.min(index, tile.tabs.length - 1)] ?? null;
		}
		this.discardPanel(key);
		await this.persistWorkspace(workspace);
		this.assistantView?.refresh();
	}

	dispose(): void {
		this.panelSessions.dispose();
		this.currentItems.clear();
	}

	private async mountPanelComponent(key: PanelKey, element: Element): Promise<unknown> {
		const panel = this.panels.get(key);
		if (!panel) return undefined;
		const item = this.currentItems.get(key);
		return await panel.mount(element, item);
	}

	async saveWorkspace(workspace: AssistantWorkspaceState): Promise<void> {
		await this.persistWorkspace(workspace);
	}

	private activateOrOpenPanelTab(key: PanelKey): void {
		activateOrOpenAssistantPanel(this.getWorkspace(), key);
	}

	private detachLegacyViews(): void {
		detachLegacyPanelViews(this.plugin.app.workspace);
	}

	private async openAssistant(): Promise<void> {
		let leaf = this.plugin.app.workspace.getLeavesOfType(OMNI_VIEW_ID)[0];
		if (!leaf) leaf = this.plugin.app.workspace.getRightLeaf(true)!!;
		await leaf.setViewState({ type: OMNI_VIEW_ID });
		await this.plugin.app.workspace.revealLeaf(leaf);
	}
}
class AssistantItemView extends ItemView {
	private component: unknown;

	constructor(leaf: WorkspaceLeaf, private manager: PanelManager) {
		super(leaf);
	}

	getViewType() { return OMNI_VIEW_ID; }
	getDisplayText() { return "Помощник ДМа"; }
	getIcon() { return OMNI_ICON_ID; }

	async onOpen() {
		this.render();
	}

	async onClose() {
		if (this.component) unmount(this.component);
		this.component = undefined;
	}

	refresh(): void {
		if (this.containerEl.isConnected) this.render();
	}

	private render(): void {
		if (this.component) unmount(this.component);
		const container = this.containerEl.children[1] as HTMLElement;
		container.style.display = "flex";
		container.style.flexDirection = "column";
		container.style.height = "100%";
		container.style.minHeight = "0";
		container.style.overflow = "hidden";
		container.empty();
		this.component = mount(OmniPanelUi, {
			target: container,
			props: {
				panels: this.manager.getPanelSummaries(),
				initialWorkspace: this.manager.getVisibleWorkspace(),
				mediaPlayback: this.manager.getMediaPlayback(),
				onMusicVolumeChange: (volume: number) => this.manager.setMusicVolume(volume),
				search: (query: string) => this.manager.search(query),
				subscribeCatalog: (listener: () => void) => this.manager.subscribeCatalog(listener),
				openResult: (result: PanelSearchResult) => this.manager.openSearchResult(result),
				mountPanel: (key: PanelKey, element: Element) => this.manager.mountPanel(key, element),
				discardPanel: (key: PanelKey) => this.manager.discardPanel(key),
				requestClosePanel: (key: PanelKey) => this.manager.requestClosePanel(key),
				saveWorkspace: (workspace: AssistantWorkspaceState) => this.manager.saveWorkspace(workspace),
			},
		});
	}
}
