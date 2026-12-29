import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import Harness from "./PackBackgroundTablesHarness.svelte";

afterEach(cleanup);
it("preserves absence, empty arrays, repeated values and empty rows while editing", async () => {
    render(Harness);
    const value = () => screen.getByTestId("tables").textContent;
    expect(value()).toBe("undefined");
    await fireEvent.click(screen.getByLabelText("Таблицы указаны"));
    expect(value()).toBe("[]");
    await fireEvent.click(screen.getByText("Добавить таблицу"));
    await fireEvent.input(screen.getByLabelText("Тип таблицы 1"), { target: { value: "черта" } });
    await fireEvent.input(screen.getByLabelText("Формула таблицы 1"), { target: { value: "1d6" } });
    await fireEvent.click(screen.getByText("Добавить заголовок таблицы 1"));
    await fireEvent.click(screen.getByText("Добавить заголовок таблицы 1"));
    await fireEvent.input(screen.getByLabelText("Заголовок 1 таблицы 1"), { target: { value: "A" } });
    await fireEvent.input(screen.getByLabelText("Заголовок 2 таблицы 1"), { target: { value: "A" } });
    await fireEvent.click(screen.getByText("Добавить строку таблицы 1"));
    await fireEvent.click(screen.getByText("Добавить строку таблицы 1"));
    await fireEvent.click(screen.getByText("Добавить ячейку строки 2 таблицы 1"));
    expect(JSON.parse(value()!)).toEqual([{ type: "черта", name: "", formula: "1d6", thead: ["A", "A"], tbody: [[], [""]] }]);
    await fireEvent.click(screen.getByLabelText("Переместить строку 2 таблицы 1 вверх"));
    expect(JSON.parse(value()!)[0].tbody).toEqual([[""], []]);
    await fireEvent.click(screen.getByText("Удалить таблицу 1"));
    expect(value()).toBe("[]");
    await fireEvent.click(screen.getByLabelText("Таблицы указаны"));
    expect(value()).toBe("undefined");
});
