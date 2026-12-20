<script lang="ts">
    import AutocompleteInput from "../../layout/uikit/AutocompleteInput.svelte";
    import type { PackEntity } from "../../../domain/content-pack";

    let { onSelect }: { onSelect: (id: string) => void } = $props();
    let value = $state("");
    export function getValue() { return value.trim(); }
    let items = $state<Array<{ entityId: string; name: { rus: string; eng: string } }>>([]);
    export function setItems(entities: PackEntity[]) {
        items = entities.map(entity => ({ entityId: entity.entityId, name: {
            rus: `${entity.name.ru ?? entity.name.en ?? entity.entityId} · ${entity.entityId}`,
            eng: `${entity.name.en ?? ""} ${entity.entityId}`,
        } }));
    }
</script>

<AutocompleteInput bind:value placeholder="пакет:карточка" {items} onSelect={(item) => { value = item.entityId; onSelect(item.entityId); }} />
