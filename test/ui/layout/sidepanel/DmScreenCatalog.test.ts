import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { MarkdownRenderer } from "obsidian";
import DmScreenSidePanelUi from "src/ui/layout/sidepanel/DmScreenSidePanelUi.svelte";

afterEach(cleanup);

it("closes a displayed rule after its package becomes unavailable", async () => {
    const rule = { url: "book:rule", origin: "pack" as const, name: { rus: "Правило", eng: "Rule" }, order: 0,
        source: { name: "", shortName: "", group: { name: "", shortName: "" } }, description: "Описание" };
    let notify = () => {};
    let available = true;
    const getFullItem = vi.fn(async () => available ? rule : null);
    vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, _text, element) => { element.innerHTML = '<strong>Описание</strong><a href="dnd:book:rule">Ссылка</a>'; });
    const onPackEntityClick = vi.fn(async () => {});
    render(DmScreenSidePanelUi, {
        item: rule, children: [], uiEventListener: { app: {}, onPackEntityClick }, getFullItem, getRoots: async () => [],
        getFilteredItems: async () => [], getChildren: async () => [], getChildrenCount: async () => 0,
        subscribeCatalog: (listener: () => void) => { notify = listener; return () => {}; },
        saveItem: async () => ({ ok: true }), createItem: () => undefined, deleteItem: async () => true,
    });
    expect((await screen.findByText("Описание")).tagName).toBe("STRONG");
    (await screen.findByText("Ссылка")).click();
    expect(onPackEntityClick).toHaveBeenCalledWith("book:rule");
    available = false;
    notify();
    await waitFor(() => expect(screen.queryByText("Описание")).toBeNull());
    expect(getFullItem).toHaveBeenCalled();
});

it("passes a rule deletion to the repository and returns to the root", async () => {
    const rule = { url: "book:rule", origin: "pack" as const, name: { rus: "Правило", eng: "Rule" }, order: 0,
        source: { name: "", shortName: "", group: { name: "", shortName: "" } }, description: "Текст" };
    const remove = vi.fn(async () => true);
    render(DmScreenSidePanelUi, {
        item: rule, children: [], uiEventListener: { app: {} }, getFullItem: async () => rule, getRoots: async () => [],
        getFilteredItems: async () => [], getChildren: async () => [], getChildrenCount: async () => 0,
        saveItem: async () => ({ ok: true }), createItem: () => undefined, deleteItem: remove,
    });
    await fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("book:rule"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Удалить" })).toBeNull());
});
