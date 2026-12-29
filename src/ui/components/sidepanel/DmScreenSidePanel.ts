import type { DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
import DmScreenSidePanelUi from "src/ui/layout/sidepanel/DmScreenSidePanelUi.svelte";
import { mount } from "svelte";
import { BaseSidePanel } from "./BaseSidePanel";
import type { DmScreen } from "src/domain/repositories/DmScreen";

export class DmScreenSidePanel extends BaseSidePanel<DmScreenItem, DmScreenItem, any> {

    getKey() { return "dm-screen" as const; }
    getRibbonIconName(): string { return "book-open"; }
    getTitle(): string { return "Ширма"; }

    async mountSvelteComponent(element: Element) {
        const dmScreenRepository = this.repository as DmScreen & { getFavoriteArticles(): Promise<DmScreenItem[]> };
        return mount(DmScreenSidePanelUi, {
            target: element,
            props: {
                item: this.fullItem,
                children: await dmScreenRepository.getAllRootItems(),
                uiEventListener: this.uiEventListener,
                getFilteredItems: async (name: string) => await dmScreenRepository.getFilteredItems(name),
                getChildrenCount: async (item: DmScreenItem) => await dmScreenRepository.getChildrenCount(item),
                getChildren: async (item: DmScreenItem) => await dmScreenRepository.getChildren(item),
                getFullItem: async (item: DmScreenItem) => await dmScreenRepository.getFullItem(item),
				subscribeCatalog: (listener: (url: string) => void) => dmScreenRepository.subscribeExternalChanges?.(listener) ?? (() => {}),
				getRoots: async () => dmScreenRepository.getAllRootItems(),
				saveItem: (item: DmScreenItem, originalUrl?: string) => dmScreenRepository.putItem(item, { originalUrl }),
				deleteItem: (id: string) => dmScreenRepository.deleteItem(id),
				createItem: () => dmScreenRepository.createEmptyFullItem(),
				favorites: dmScreenRepository.favorites,
				getFavoriteArticles: async () => await dmScreenRepository.getFavoriteArticles(),
            },
        });
    }
}
