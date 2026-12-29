<script lang="ts">
    import type { FullBackground } from "src/domain/models/background/FullBackground";
    type Tables = FullBackground["personalizationTables"];
    let { tables = $bindable<Tables>() }: { tables: Tables } = $props();
    const emptyTable = () => ({ type: "", name: "", formula: "", thead: [], tbody: [] });
    function move<T>(values: T[], from: number, to: number) {
        if (to < 0 || to >= values.length) return;
        const [value] = values.splice(from, 1);
        values.splice(to, 0, value);
    }
</script>

<fieldset class="pack-tables">
    <legend>Таблицы персонализации</legend>
    <label><input type="checkbox" checked={tables !== undefined} onchange={(event) => { tables = event.currentTarget.checked ? [] : undefined; }} /> Таблицы указаны</label>
    {#if tables !== undefined}
        {#each tables as table, index}
            <fieldset>
                <legend>Таблица {index + 1}</legend>
                <label>Тип <input aria-label={`Тип таблицы ${index + 1}`} bind:value={table.type} /></label>
                <label>Название <input aria-label={`Название таблицы ${index + 1}`} bind:value={table.name} /></label>
                <label>Формула <input aria-label={`Формула таблицы ${index + 1}`} bind:value={table.formula} /></label>
                <button type="button" aria-label={`Переместить таблицу ${index + 1} вверх`} disabled={index === 0} onclick={() => move(tables!, index, index - 1)}>↑</button>
                <button type="button" aria-label={`Переместить таблицу ${index + 1} вниз`} disabled={index === tables!.length - 1} onclick={() => move(tables!, index, index + 1)}>↓</button>
                <button type="button" onclick={() => tables!.splice(index, 1)}>Удалить таблицу {index + 1}</button>
                <div>Заголовки</div>
                {#each table.thead as header, column}
                    <label>Заголовок {column + 1} <input aria-label={`Заголовок ${column + 1} таблицы ${index + 1}`} value={header} oninput={(event) => { table.thead[column] = event.currentTarget.value; }} /></label>
                    <button type="button" aria-label={`Удалить заголовок ${column + 1} таблицы ${index + 1}`} onclick={() => table.thead.splice(column, 1)}>Удалить</button>
                    <button type="button" aria-label={`Переместить заголовок ${column + 1} таблицы ${index + 1} влево`} disabled={column === 0} onclick={() => move(table.thead, column, column - 1)}>←</button>
                    <button type="button" aria-label={`Переместить заголовок ${column + 1} таблицы ${index + 1} вправо`} disabled={column === table.thead.length - 1} onclick={() => move(table.thead, column, column + 1)}>→</button>
                {/each}
                <button type="button" onclick={() => table.thead.push("")}>Добавить заголовок таблицы {index + 1}</button>
                {#each table.tbody as row, rowIndex}
                    <fieldset>
                        <legend>Строка {rowIndex + 1}</legend>
                        {#each row as cell, column}
                            <label>Ячейка {column + 1} <input aria-label={`Ячейка ${column + 1} строки ${rowIndex + 1} таблицы ${index + 1}`} value={cell} oninput={(event) => { row[column] = event.currentTarget.value; }} /></label>
                            <button type="button" aria-label={`Удалить ячейку ${column + 1} строки ${rowIndex + 1} таблицы ${index + 1}`} onclick={() => row.splice(column, 1)}>Удалить</button>
                            <button type="button" aria-label={`Переместить ячейку ${column + 1} строки ${rowIndex + 1} таблицы ${index + 1} влево`} disabled={column === 0} onclick={() => move(row, column, column - 1)}>←</button>
                            <button type="button" aria-label={`Переместить ячейку ${column + 1} строки ${rowIndex + 1} таблицы ${index + 1} вправо`} disabled={column === row.length - 1} onclick={() => move(row, column, column + 1)}>→</button>
                        {/each}
                        <button type="button" onclick={() => row.push("")}>Добавить ячейку строки {rowIndex + 1} таблицы {index + 1}</button>
                        <button type="button" aria-label={`Переместить строку ${rowIndex + 1} таблицы ${index + 1} вверх`} disabled={rowIndex === 0} onclick={() => move(table.tbody, rowIndex, rowIndex - 1)}>↑</button>
                        <button type="button" aria-label={`Переместить строку ${rowIndex + 1} таблицы ${index + 1} вниз`} disabled={rowIndex === table.tbody.length - 1} onclick={() => move(table.tbody, rowIndex, rowIndex + 1)}>↓</button>
                        <button type="button" onclick={() => table.tbody.splice(rowIndex, 1)}>Удалить строку {rowIndex + 1} таблицы {index + 1}</button>
                    </fieldset>
                {/each}
                <button type="button" onclick={() => table.tbody.push([])}>Добавить строку таблицы {index + 1}</button>
            </fieldset>
        {/each}
        <button type="button" onclick={() => tables!.push(emptyTable())}>Добавить таблицу</button>
    {/if}
</fieldset>

<style>
    .pack-tables, fieldset { display: grid; gap: 6px; min-width: 0; }
    label { display: flex; gap: 6px; align-items: center; }
    input:not([type="checkbox"]) { min-width: 0; flex: 1; }
</style>
