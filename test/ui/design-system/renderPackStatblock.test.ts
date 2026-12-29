import { Component, MarkdownRenderer } from "obsidian";
import { expect, it, vi } from "vitest";
import { renderPackStatblock } from "src/ui/design-system/renderPackStatblock";
import type { FullStatblockViewModel } from "@dnd-dm-tools/design-system";

it("renders nested monster markdown without changing the editable source", async () => {
    const render = vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, text, target) => {
        target.innerHTML = `<p>${text}</p><script>unsafe()</script>`;
    });
    const source = { descriptionHtml: "Description", traits: [{ html: "Trait" }], actions: { items: [{ html: "Action" }] } } as unknown as FullStatblockViewModel;
    const result = await renderPackStatblock(source, {} as never, new Component());
    expect(result.descriptionHtml).toBe("<p>Description</p>");
    expect(result.traits?.[0].html).toBe("<p>Trait</p>");
    expect(result.actions?.items[0].html).toBe("<p>Action</p>");
    expect(source.traits?.[0].html).toBe("Trait");
    render.mockRestore();
});
