<script lang="ts">
    import PackBackgroundTablesEditor from "src/ui/design-system/PackBackgroundTablesEditor.svelte";
    import type { FullBackground } from "src/domain/models/background/FullBackground";
    let tables: FullBackground["personalizationTables"] = $state();
</script>
<PackBackgroundTablesEditor bind:tables />
<output data-testid="tables">{JSON.stringify(tables) ?? "undefined"}</output>
