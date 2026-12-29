<script lang="ts">
	import "./colors.css";
	import Coins from "lucide-svelte/icons/coins";
	import Weight from "lucide-svelte/icons/weight";
	import ChipsList, { type ChipsListItem } from "./ChipsList.svelte";
	import FullItemHeader from "./FullItemHeader.svelte";
	import TextBlock from "./TextBlock.svelte";
	import type {
		FullEquipmentEntityLink,
		FullEquipmentViewModel,
	} from "./FullEquipmentViewModel";

	type Props = {
		equipment: FullEquipmentViewModel;
		onCopyEquipment?: (equipment: FullEquipmentViewModel) => void | Promise<void>;
		onCopyText?: (text: string) => void;
		onEntityLinkClick?: (link: FullEquipmentEntityLink) => void | Promise<void>;
		editable?: boolean;
		packCatalog?: boolean;
		packMarkdown?: boolean;
		theme?: "dark" | "light";
	};

	let {
		equipment = $bindable<FullEquipmentViewModel>(),
		onCopyEquipment,
		onCopyText,
		onEntityLinkClick,
		editable = false,
		packCatalog = false,
		packMarkdown = false,
		theme = "dark",
	}: Props = $props();

	const accentBackground = "var(--full-equipment-accent)";
	let accentColor = $derived(colorForTheme("var(--ds-equipment-sub)"));
	let gradientStart = $derived(colorForTheme("var(--ds-equipment)"));
	let gradientEnd = $derived(colorForTheme("var(--ds-equipment-sub)"));
	let categoryText = $derived(equipment.categories.join(", "));
	let isHomebrew = $derived(Boolean(equipment.homebrew || equipment.source.homebrew));
	let chips = $derived.by<ChipsListItem[]>(() => {
		const items: ChipsListItem[] = [];

		if (equipment.price) {
			items.push({
				text: equipment.price,
				icon: Coins,
				iconTooltip: "Стоимость",
				background: accentBackground,
				onTextChange: (price) => (equipment.price = price),
			});
		}

		if (equipment.weight !== undefined) {
			items.push({
				text: formatWeight(equipment.weight),
				icon: Weight,
				iconTooltip: "Вес",
				background: accentBackground,
				onTextChange: updateWeight,
			});
		}

		return items;
	});

	function colorForTheme(token: string): string {
		return theme === "light" ? token.replace(/var\((--ds-[\w-]+)\)/gu, "var($1-light)") : token;
	}

	function formatWeight(weight: number): string {
		return `${weight} фун`;
	}

	function updateWeight(value: string) {
		const weight = Number(value.replace(",", ".").replace(/\s*фун\.?\s*$/iu, "").trim());
		if (Number.isFinite(weight)) equipment.weight = weight;
	}

	function updateCategories(value: string) {
		equipment.categories = value
			.split(",")
			.map((category) => category.trim())
			.filter((category) => category.length > 0);
	}

	function updateDescription(html: string) {
		equipment.description = { ...(equipment.description ?? {}), html };
	}
</script>

<article
	class="full-equipment"
	data-theme={theme}
	style={`--full-equipment-gradient-start: ${gradientStart}; --full-equipment-gradient-end: ${gradientEnd}; --full-equipment-accent: ${accentColor};`}
>
	<FullItemHeader
		bind:russianName={equipment.russianName}
		bind:englishName={equipment.englishName}
		bind:entityLink={equipment.entityLink}
		info={categoryText}
		bind:source={equipment.source}
		onCopy={onCopyText}
		sourceSuffix={isHomebrew ? "*" : ""}
		wrapRussianName={true}
		onInfoChange={updateCategories}
		infoEditable={!packCatalog}
		{editable}
		{theme}
	/>

	{#if chips.length > 0}
		<ChipsList {chips} {editable} showAddButton={false} {theme} />
	{/if}

	{#if editable || (!packMarkdown && equipment.description?.html)}
		<TextBlock html={equipment.description?.html ?? ""} onHtmlChange={updateDescription} accentColor={accentColor} {onEntityLinkClick} {editable} {theme} />
	{/if}
</article>

<style>
	.full-equipment {
		--ds-color-strength: 100%;

		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 12px;
		width: 100%;
		min-width: 0;
		border-radius: var(--dnd-ui-radius-lg, 8px);
		padding: 8px;
		background:
			linear-gradient(
				180deg,
				color-mix(in srgb, var(--full-equipment-gradient-start) var(--ds-gradient-strength, 20%), transparent),
				color-mix(in srgb, var(--full-equipment-gradient-end) var(--ds-gradient-strength, 20%), transparent)
			),
			var(--ds-full-surface);
		color: #fff;
		font-family: "Golos Text", sans-serif;
	}

	.full-equipment[data-theme="light"],
	.full-equipment[data-theme="light"] :global([data-theme="light"]) {
		--ds-color-strength: 100%;
	}

	.full-equipment[data-theme="light"] { color: #1f2937; }

	.full-equipment :global(.text-block),
	.full-equipment :global(.rich-content) {
		align-self: stretch;
		width: 100%;
	}

	.full-equipment :global(.rich-content) { text-align: justify; }
</style>
