<script lang="ts">
 import Editor from "src/ui/design-system/PackArtifactDetailsEditor.svelte";
 import type { FullArtifact } from "src/domain/models/artifact/FullArtifact";
 let detailType: FullArtifact["detailType"] = $state();
 let detailCustomization: FullArtifact["detailCustomization"] = $state();
</script>
<Editor bind:detailType bind:detailCustomization />
<output data-testid="types">{JSON.stringify(detailType) ?? "undefined"}</output>
<output data-testid="options">{JSON.stringify(detailCustomization) ?? "undefined"}</output>
