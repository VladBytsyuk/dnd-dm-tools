<script lang="ts">
    import type { FullClassViewModel } from "@dnd-dm-tools/design-system";
    let { progression = $bindable<FullClassViewModel["progression"]>() }: { progression?: FullClassViewModel["progression"] } = $props();
    function move<T>(items: T[], from: number, to: number) {
        if (to < 0 || to >= items.length) return;
        const [item] = items.splice(from, 1);
        items.splice(to, 0, item);
    }
</script>
<label><input type="checkbox" checked={progression !== undefined} onchange={(event) => { progression = event.currentTarget.checked ? { columns: [], levels: [] } : undefined; }} /> Прогрессия указана</label>
{#if progression}
    <fieldset><legend>Колонки</legend>
        {#each progression.columns as column, index}
            <div>
                <input aria-label={`Ключ колонки ${index + 1}`} bind:value={column.key} placeholder="Ключ" />
                <input aria-label={`Название колонки ${index + 1}`} bind:value={column.label} placeholder="Название" />
                <label><input type="checkbox" checked={column.prefix !== undefined} onchange={(event) => { column.prefix = event.currentTarget.checked ? "" : undefined; }} /> Префикс</label>
                {#if column.prefix !== undefined}<input aria-label={`Префикс ${index + 1}`} bind:value={column.prefix} />{/if}
                <label><input type="checkbox" checked={column.suffix !== undefined} onchange={(event) => { column.suffix = event.currentTarget.checked ? "" : undefined; }} /> Суффикс</label>
                {#if column.suffix !== undefined}<input aria-label={`Суффикс ${index + 1}`} bind:value={column.suffix} />{/if}
                <button type="button" aria-label={`Переместить колонку ${index + 1} вверх`} disabled={index === 0} onclick={() => move(progression!.columns, index, index - 1)}>↑</button>
                <button type="button" aria-label={`Переместить колонку ${index + 1} вниз`} disabled={index === progression!.columns.length - 1} onclick={() => move(progression!.columns, index, index + 1)}>↓</button>
                <button type="button" onclick={() => progression!.columns.splice(index, 1)}>Удалить колонку</button>
            </div>
        {/each}
        <button type="button" onclick={() => progression!.columns.push({ key: "", label: "" })}>Добавить колонку</button>
    </fieldset>
    <fieldset><legend>Уровни</legend>
        {#each progression.levels as level, index}
            <fieldset><legend>Строка {index + 1}</legend>
                <label>Уровень <input type="number" aria-label={`Уровень ${index + 1}`} bind:value={level.level} /></label>
                <label>Бонус мастерства <input type="number" aria-label={`Бонус мастерства ${index + 1}`} bind:value={level.proficiencyBonus} /></label>
                <label><input type="checkbox" checked={level.features !== undefined} onchange={(event) => { level.features = event.currentTarget.checked ? [] : undefined; }} /> Умения указаны</label>
                {#each level.features ?? [] as feature, featureIndex}
                    <input aria-label={`Умение ${index + 1}.${featureIndex + 1}`} value={feature} oninput={(event) => { level.features![featureIndex] = event.currentTarget.value; }} />
                    <button type="button" aria-label={`Переместить умение ${index + 1}.${featureIndex + 1} вверх`} disabled={featureIndex === 0} onclick={() => move(level.features!, featureIndex, featureIndex - 1)}>↑</button>
                    <button type="button" aria-label={`Переместить умение ${index + 1}.${featureIndex + 1} вниз`} disabled={featureIndex === level.features!.length - 1} onclick={() => move(level.features!, featureIndex, featureIndex + 1)}>↓</button>
                    <button type="button" onclick={() => level.features!.splice(featureIndex, 1)}>Удалить умение</button>
                {/each}
                {#if level.features}<button type="button" onclick={() => level.features!.push("")}>Добавить умение</button>{/if}
                <label><input type="checkbox" checked={level.values !== undefined} onchange={(event) => { level.values = event.currentTarget.checked ? {} : undefined; }} /> Значения указаны</label>
                {#if level.values}
                    {#each Object.entries(level.values) as [key, value]}
                        <label>{key} <select aria-label={`Тип ${index + 1}.${key}`} value={typeof value} onchange={(event) => { level.values![key] = event.currentTarget.value === "number" ? 0 : ""; }}><option value="string">Текст</option><option value="number">Число</option></select>
                        <input aria-label={`Значение ${index + 1}.${key}`} value={String(value)} oninput={(event) => { level.values![key] = typeof value === "number" ? Number(event.currentTarget.value) : event.currentTarget.value; }} /></label>
                        <button type="button" onclick={() => { delete level.values![key]; }}>Удалить значение</button>
                    {/each}
                    {#each progression.columns as column}
                        {#if column.key && !(column.key in level.values)}<button type="button" onclick={() => { level.values![column.key] = ""; }}>Добавить значение {column.key}</button>{/if}
                    {/each}
                {/if}
                <button type="button" aria-label={`Переместить строку ${index + 1} вверх`} disabled={index === 0} onclick={() => move(progression!.levels, index, index - 1)}>↑</button>
                <button type="button" aria-label={`Переместить строку ${index + 1} вниз`} disabled={index === progression!.levels.length - 1} onclick={() => move(progression!.levels, index, index + 1)}>↓</button>
                <button type="button" onclick={() => progression!.levels.splice(index, 1)}>Удалить строку</button>
            </fieldset>
        {/each}
        <button type="button" onclick={() => progression!.levels.push({ level: 0, proficiencyBonus: 0 })}>Добавить строку</button>
    </fieldset>
{/if}
