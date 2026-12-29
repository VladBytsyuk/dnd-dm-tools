import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { MarkdownRenderer } from "obsidian";
import { afterEach, expect, it, vi } from "vitest";
import PackMarkdown from "src/ui/layout/uikit/PackMarkdown.svelte";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("renders markdown links and resolves embedded pack images offline", async () => {
    vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, _text, target) => {
        target.innerHTML = '<strong>Текст</strong><a href="dnd:book:spell">Искра</a><img alt="Портрет" src="dnd:book:portrait">';
    });
    const onPackEntityClick = vi.fn(async () => {});
    const onImageRequested = vi.fn(async () => "blob:portrait");
    render(PackMarkdown, { markdown: "**Текст**", uiEventListener: { app: {}, onPackEntityClick, onImageRequested } });
    expect((await screen.findByText("Текст")).tagName).toBe("STRONG");
    (await screen.findByText("Искра")).click();
    expect(onPackEntityClick).toHaveBeenCalledWith("book:spell");
    await waitFor(() => expect(screen.getByAltText("Портрет").getAttribute("src")).toBe("blob:portrait"));
    expect(onImageRequested).toHaveBeenCalledWith("dnd:book:portrait");
});
