import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import Harness from "./PackMonsterListsHarness.svelte";

afterEach(cleanup);
it("preserves absence, empty lists and exact ordered values while editing", async () => {
    render(Harness);
    const lists = () => JSON.parse(screen.getByTestId("lists").textContent!);
    await fireEvent.click(screen.getByLabelText("Языки: список указан"));
    expect(lists().languages).toEqual([]);
    await fireEvent.click(screen.getByText("Добавить: Языки"));
    expect(lists().languages).toEqual([""]);
    await fireEvent.input(screen.getByLabelText("Иммунитеты к урону 2"), { target: { value: " холод, огонь " } });
    expect(lists().damageImmunities).toEqual(["  яд  ", " холод, огонь ", "  яд  "]);
    await fireEvent.click(screen.getByLabelText("Переместить Иммунитеты к урону 2 вверх"));
    expect(lists().damageImmunities).toEqual([" холод, огонь ", "  яд  ", "  яд  "]);
    await fireEvent.click(screen.getByLabelText("Удалить Языки 1"));
    expect(lists().languages).toEqual([]);
    await fireEvent.click(screen.getByLabelText("Языки: список указан"));
    expect(lists()).not.toHaveProperty("languages");
    expect(JSON.parse(screen.getByTestId("changed").textContent!)).toContain("damageImmunities");
});
