import { fireEvent, screen } from "@testing-library/dom";
import { flushSync, mount, unmount } from "svelte";
import { expect, it, vi } from "vitest";
import PackAutocomplete from "../../../../src/ui/components/content-pack/PackAutocomplete.svelte";
import type { PackEntity } from "../../../../src/domain/content-pack";

it("updates an open dropdown without losing the query and selects the full ID", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const onSelect = vi.fn();
    const component = mount(PackAutocomplete, { target: host, props: { onSelect } });
    const note = (id: string): PackEntity => ({ entityId: id, kind: "note", name: { ru: "Заметка" }, data: { markdown: "" } });
    flushSync(() => component.setItems([note("one:first")]));
    const input = screen.getByPlaceholderText("пакет:карточка") as HTMLInputElement;
    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "Заметка" } });
    expect(screen.getByText("Заметка · one:first")).toBeTruthy();
    flushSync(() => component.setItems([note("two:second")]));
    expect(input.value).toBe("Заметка");
    expect(screen.queryByText("Заметка · one:first")).toBeNull();
    await fireEvent.click(screen.getByText("Заметка · two:second"));
    expect(onSelect).toHaveBeenCalledWith("two:second");
    await unmount(component);
    host.remove();
});
