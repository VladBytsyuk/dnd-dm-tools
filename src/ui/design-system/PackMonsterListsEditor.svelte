<script lang="ts">
    import type { FullMonster } from "src/domain/models/monster/FullMonster";
    type ListKey = "damageVulnerabilities" | "damageResistances" | "damageImmunities" | "conditionImmunities" | "languages";
    export type MonsterLists = Pick<FullMonster, ListKey>;
    let { lists = $bindable<MonsterLists>(), onChange }: { lists: MonsterLists; onChange: (key: ListKey) => void } = $props();
    const fields: { key: ListKey; label: string }[] = [
        { key: "damageVulnerabilities", label: "Уязвимости" },
        { key: "damageResistances", label: "Сопротивления" },
        { key: "damageImmunities", label: "Иммунитеты к урону" },
        { key: "conditionImmunities", label: "Иммунитеты к состояниям" },
        { key: "languages", label: "Языки" },
    ];
    function move(key: ListKey, from: number, to: number) {
        const values = lists[key];
        if (!values || to < 0 || to >= values.length) return;
        const [value] = values.splice(from, 1);
        values.splice(to, 0, value);
        onChange(key);
    }
</script>

<fieldset class="monster-lists">
    <legend>Точные списки существа</legend>
    <p>Изменённые здесь списки сохраняются вместо соответствующих строк карточки.</p>
    {#each fields as field}
        <fieldset>
            <legend>{field.label}</legend>
            <label><input type="checkbox" aria-label={`${field.label}: список указан`} checked={lists[field.key] !== undefined} onchange={(event) => { lists[field.key] = event.currentTarget.checked ? [] : undefined; onChange(field.key); }} /> Список указан</label>
            {#if lists[field.key] !== undefined}
                {#each lists[field.key]! as value, index}
                    <label>{field.label} {index + 1} <input aria-label={`${field.label} ${index + 1}`} {value} oninput={(event) => { lists[field.key]![index] = event.currentTarget.value; onChange(field.key); }} /></label>
                    <button type="button" aria-label={`Переместить ${field.label} ${index + 1} вверх`} disabled={index === 0} onclick={() => move(field.key, index, index - 1)}>↑</button>
                    <button type="button" aria-label={`Переместить ${field.label} ${index + 1} вниз`} disabled={index === lists[field.key]!.length - 1} onclick={() => move(field.key, index, index + 1)}>↓</button>
                    <button type="button" aria-label={`Удалить ${field.label} ${index + 1}`} onclick={() => { lists[field.key]!.splice(index, 1); onChange(field.key); }}>Удалить</button>
                {/each}
                <button type="button" onclick={() => { lists[field.key]!.push(""); onChange(field.key); }}>Добавить: {field.label}</button>
            {/if}
        </fieldset>
    {/each}
</fieldset>

<style>
    fieldset { display: grid; gap: 6px; min-width: 0; }
    label { display: flex; gap: 6px; align-items: center; }
    input:not([type="checkbox"]) { min-width: 0; flex: 1; }
</style>
