import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import TextBlock from "../../../design-system/src/lib/TextBlock.svelte";

afterEach(cleanup);

it("keeps a full pack ID in rich text and passes it to the entity handler", async () => {
    const handler = vi.fn();
    render(TextBlock, { html: '<p><a href="dnd:book:spell">Искра</a></p>', onEntityLinkClick: handler });
    await fireEvent.click(screen.getByText("Искра"));
    expect(handler).toHaveBeenCalledWith({ href: "dnd:book:spell", label: "Искра" });
});
