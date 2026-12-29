<script lang="ts">
    import type { FullArtifactViewModel } from "@dnd-dm-tools/design-system";
    let { detailType = $bindable<FullArtifactViewModel["detailType"]>(), detailCustomization = $bindable<FullArtifactViewModel["detailCustomization"]>() }: { detailType?: FullArtifactViewModel["detailType"]; detailCustomization?: FullArtifactViewModel["detailCustomization"] } = $props();
    function move<T>(items: T[], from: number, to: number) { if (to < 0 || to >= items.length) return; const [item] = items.splice(from, 1); items.splice(to, 0, item); }
</script>
<fieldset><legend>Базовые предметы</legend>
    <label><input type="checkbox" checked={detailType !== undefined} onchange={(e) => { detailType = e.currentTarget.checked ? [] : undefined; }} /> Список базовых предметов указан</label>
    {#each detailType ?? [] as item, i}
        <div>
            <label>Название <input aria-label={`Название базового предмета ${i + 1}`} bind:value={item.name} /></label>
            <label>Тип <input aria-label={`Тип базового предмета ${i + 1}`} bind:value={item.type} /></label>
            <label>Полный ID <input aria-label={`ID базового предмета ${i + 1}`} value={item.url ?? ""} oninput={(e) => { item.url = e.currentTarget.value || null; }} /></label>
            <button type="button" aria-label={`Переместить базовый предмет ${i + 1} вверх`} disabled={i === 0} onclick={() => move(detailType!, i, i - 1)}>↑</button>
            <button type="button" aria-label={`Переместить базовый предмет ${i + 1} вниз`} disabled={i === detailType!.length - 1} onclick={() => move(detailType!, i, i + 1)}>↓</button>
            <button type="button" onclick={() => detailType!.splice(i, 1)}>Удалить базовый предмет</button>
        </div>
    {/each}
    {#if detailType}<button type="button" onclick={() => detailType!.push({ name: "", type: "", url: null })}>Добавить базовый предмет</button>{/if}
</fieldset>
<fieldset><legend>Варианты настройки</legend>
    <label><input type="checkbox" checked={detailCustomization !== undefined} onchange={(e) => { detailCustomization = e.currentTarget.checked ? [] : undefined; }} /> Варианты настройки указаны</label>
    {#each detailCustomization ?? [] as option, i}
        <div>
            <textarea aria-label={`Вариант настройки ${i + 1}`} value={option} oninput={(e) => { detailCustomization![i] = e.currentTarget.value; }}></textarea>
            <button type="button" aria-label={`Переместить вариант ${i + 1} вверх`} disabled={i === 0} onclick={() => move(detailCustomization!, i, i - 1)}>↑</button>
            <button type="button" aria-label={`Переместить вариант ${i + 1} вниз`} disabled={i === detailCustomization!.length - 1} onclick={() => move(detailCustomization!, i, i + 1)}>↓</button>
            <button type="button" onclick={() => detailCustomization!.splice(i, 1)}>Удалить вариант</button>
        </div>
    {/each}
    {#if detailCustomization}<button type="button" onclick={() => detailCustomization!.push("")}>Добавить вариант</button>{/if}
</fieldset>
