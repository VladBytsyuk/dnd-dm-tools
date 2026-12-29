import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultAssistantWorkspace } from "src/domain/models/assistant/AssistantWorkspace";
import OmniPanelUi from "src/ui/layout/omni/OmniPanelUi.svelte";

afterEach(cleanup);

describe("global catalog search", () => {
    it("refreshes an open query after the catalog changes", async () => {
        let onCatalogChange = () => {};
        const unsubscribe = vi.fn();
        let visible = true;
        const item = { name: { rus: "Искра", eng: "Spark" }, url: "book:spark", level: 0, school: "Школа", components: {}, source: { shortName: "", name: "", group: { name: "", shortName: "" } } };
        const search = vi.fn(async () => visible ? [{ panelKey: "spellbook" as const, url: item.url, title: "Искра", subtitle: "Spark", item }] : []);
        render(OmniPanelUi, {
            panels: [], initialWorkspace: createDefaultAssistantWorkspace(), search,
            subscribeCatalog: (listener: () => void) => { onCatalogChange = listener; return unsubscribe; },
            mediaPlayback: { getSnapshot: () => ({}), subscribe: () => () => {} } as never,
            onMusicVolumeChange: vi.fn(), openResult: vi.fn(), mountPanel: vi.fn(), discardPanel: vi.fn(),
            requestClosePanel: vi.fn(), saveWorkspace: vi.fn(),
        });
        await fireEvent.input(screen.getByPlaceholderText("Поиск по всем разделам"), { target: { value: "иск" } });
        await screen.findByText("Искра");
        visible = false;
        onCatalogChange();
        await waitFor(() => expect(screen.queryByText("Искра")).toBeNull());
        expect(search).toHaveBeenCalledTimes(2);
        cleanup();
        expect(unsubscribe).toHaveBeenCalledOnce();
    });
});
