<script lang="ts">
    import PackMonsterListsEditor, { type MonsterLists } from "src/ui/design-system/PackMonsterListsEditor.svelte";
    let lists: MonsterLists = $state({ damageImmunities: ["  яд  ", "", "  яд  "] });
    let changed = $state<string[]>([]);
</script>
<PackMonsterListsEditor bind:lists onChange={(key) => { changed = [...changed, key]; }} />
<output data-testid="lists">{JSON.stringify(lists)}</output>
<output data-testid="changed">{JSON.stringify(changed)}</output>
