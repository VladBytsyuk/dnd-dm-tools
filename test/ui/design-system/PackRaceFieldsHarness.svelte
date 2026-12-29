<script lang="ts">
    import Editor from "src/ui/design-system/PackRaceFieldsEditor.svelte";
    import type { FullRaceViewModel } from "@dnd-dm-tools/design-system";
    let race = $state<FullRaceViewModel>({ russianName:"", englishName:"", entityLink:"book:elf", type:{name:""}, source:{name:"",shortName:"",group:{name:"",shortName:""}}, abilities:[{key:"A",name:"",shortName:"",value:0},{key:"B",name:"",shortName:"",value:0}], size:"",speed:[{}], skills:[],description:{html:""} });
</script>
<Editor bind:race />
<output aria-label="Результат">{JSON.stringify(race)}</output>
