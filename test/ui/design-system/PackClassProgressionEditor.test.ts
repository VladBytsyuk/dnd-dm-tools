import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import Editor from "src/ui/design-system/PackClassProgressionEditor.svelte";
afterEach(cleanup);
it("edits typed progression values and keeps empty lists distinct", async () => {
    const progression = { columns: [{ key: "slots", label: "Ячейки" }], levels: [{ level: 0, proficiencyBonus: 0, features: [] as string[], values: { slots: 0 as string | number } }] };
    render(Editor, { progression });
    await fireEvent.click(screen.getByRole("button", { name: "Добавить умение" }));
    await fireEvent.input(screen.getByLabelText("Умение 1.1"), { target: { value: "" } });
    await fireEvent.change(screen.getByLabelText("Тип 1.slots"), { target: { value: "string" } });
    await fireEvent.input(screen.getByLabelText("Значение 1.slots"), { target: { value: "0" } });
    expect(screen.getByLabelText("Значение 1.slots")).toHaveProperty("value", "0");
    await fireEvent.click(screen.getByLabelText("Прогрессия указана"));
    expect(screen.queryByText("Колонки")).toBeNull();
    await fireEvent.click(screen.getByLabelText("Прогрессия указана"));
    expect(screen.getByText("Колонки")).toBeTruthy();
});
