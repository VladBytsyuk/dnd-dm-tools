<script lang="ts">
    import type { FullRaceViewModel } from "@dnd-dm-tools/design-system";
    let { race = $bindable<FullRaceViewModel>() }: { race: FullRaceViewModel } = $props();
    function move<T>(items: T[], from: number, to: number) { if (to < 0 || to >= items.length) return; const [item] = items.splice(from, 1); items.splice(to, 0, item); }
</script>
<fieldset><legend>Бонусы характеристик</legend>
    {#each race.abilities as ability, i}
        <div><label>Ключ <input aria-label={`Ключ бонуса ${i+1}`} bind:value={ability.key} /></label>
        <label>Название <input aria-label={`Название бонуса ${i+1}`} bind:value={ability.name} /></label>
        <label>Сокращение <input aria-label={`Сокращение бонуса ${i+1}`} bind:value={ability.shortName} /></label>
        <label>Значение <input type="number" aria-label={`Значение бонуса ${i+1}`} bind:value={ability.value} /></label>
        <button type="button" aria-label={`Бонус ${i+1} вверх`} disabled={i === 0} onclick={() => move(race.abilities,i,i-1)}>↑</button>
        <button type="button" aria-label={`Бонус ${i+1} вниз`} disabled={i === race.abilities.length-1} onclick={() => move(race.abilities,i,i+1)}>↓</button>
        <button type="button" onclick={() => race.abilities.splice(i,1)}>Удалить бонус</button></div>
    {/each}
    <button type="button" onclick={() => race.abilities.push({key:"",name:"",shortName:"",value:0})}>Добавить бонус</button>
</fieldset>
<fieldset><legend>Скорости</legend>
    {#each race.speed as speed, i}
        <div><label><input type="checkbox" checked={speed.name !== undefined} onchange={(e) => { speed.name = e.currentTarget.checked ? "" : undefined; }} /> Название указано</label>
        {#if speed.name !== undefined}<input aria-label={`Название скорости ${i+1}`} bind:value={speed.name} />{/if}
        <label><input type="checkbox" checked={speed.value !== undefined} onchange={(e) => { speed.value = e.currentTarget.checked ? 0 : undefined; }} /> Значение указано</label>
        {#if speed.value !== undefined}<input type="number" aria-label={`Значение скорости ${i+1}`} bind:value={speed.value} />{/if}
        <label><input type="checkbox" checked={speed.additional !== undefined} onchange={(e) => { speed.additional = e.currentTarget.checked ? "" : undefined; }} /> Дополнение указано</label>
        {#if speed.additional !== undefined}<input aria-label={`Дополнение скорости ${i+1}`} bind:value={speed.additional} />{/if}
        <button type="button" aria-label={`Скорость ${i+1} вверх`} disabled={i===0} onclick={() => move(race.speed,i,i-1)}>↑</button>
        <button type="button" aria-label={`Скорость ${i+1} вниз`} disabled={i===race.speed.length-1} onclick={() => move(race.speed,i,i+1)}>↓</button>
        <button type="button" onclick={() => race.speed.splice(i,1)}>Удалить скорость</button></div>
    {/each}
    <button type="button" onclick={() => race.speed.push({})}>Добавить скорость</button>
</fieldset>
<fieldset><legend>Умения</legend>
    {#each race.skills as skill, i}
        <label>Название <input aria-label={`Название умения ${i+1}`} bind:value={skill.name} /></label>
        <label>Текст <textarea aria-label={`Текст умения ${i+1}`} bind:value={skill.html}></textarea></label>
        <button type="button" aria-label={`Умение ${i+1} вверх`} disabled={i===0} onclick={() => move(race.skills,i,i-1)}>↑</button>
        <button type="button" aria-label={`Умение ${i+1} вниз`} disabled={i===race.skills.length-1} onclick={() => move(race.skills,i,i+1)}>↓</button>
        <button type="button" onclick={() => race.skills.splice(i,1)}>Удалить умение</button>
    {/each}
    <button type="button" onclick={() => race.skills.push({name:"",html:""})}>Добавить умение расы</button>
</fieldset>
<fieldset><legend>Дополнительные разделы</legend>
    <label><input type="checkbox" checked={race.additionalSections !== undefined} onchange={(e) => { race.additionalSections = e.currentTarget.checked ? [] : undefined; }} /> Разделы указаны</label>
    {#each race.additionalSections ?? [] as section, i}
        <label>Название <input aria-label={`Название раздела ${i+1}`} bind:value={section.title} /></label>
        <label>Текст <textarea aria-label={`Текст раздела ${i+1}`} bind:value={section.html}></textarea></label>
        <button type="button" aria-label={`Раздел ${i+1} вверх`} disabled={i===0} onclick={() => move(race.additionalSections!,i,i-1)}>↑</button>
        <button type="button" aria-label={`Раздел ${i+1} вниз`} disabled={i===race.additionalSections!.length-1} onclick={() => move(race.additionalSections!,i,i+1)}>↓</button>
        <button type="button" onclick={() => race.additionalSections!.splice(i,1)}>Удалить раздел</button>
    {/each}
    {#if race.additionalSections}<button type="button" onclick={() => race.additionalSections!.push({title:"",html:""})}>Добавить раздел расы</button>{/if}
</fieldset>
