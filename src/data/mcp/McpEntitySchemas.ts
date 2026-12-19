import { z } from "zod/v4";
import {
	contentNameSchema,
	contentSourceSchema,
	legacyReferencePayloadSchemas,
	normalizeReadFields,
	normalizeReadMonster,
} from "src/domain/content/ContentPayloadSchemas";

export const MCP_REFERENCE_KINDS = ["bestiary", "spellbook", "arsenal", "armory", "equipment", "artifactory", "backgrounds", "feats", "races"] as const;
export const MCP_MEDIA_KINDS = ["adventure", "scene", "track", "playlist"] as const;
export const MCP_ENTITY_KINDS = [...MCP_REFERENCE_KINDS, ...MCP_MEDIA_KINDS] as const;
export type McpReferenceKind = typeof MCP_REFERENCE_KINDS[number];
export type McpEntityKind = typeof MCP_ENTITY_KINDS[number];
export const MCP_ENTITY_URL_PREFIXES: Record<McpEntityKind, string> = {
	bestiary: "/bestiary/", spellbook: "/spells/", arsenal: "/weapons/", armory: "/armors/", equipment: "/items/",
	artifactory: "/items/magic/", backgrounds: "/backgrounds/", feats: "/feats/", races: "/races/",
	adventure: "/adventure/", scene: "/scene/", track: "/track/", playlist: "/playlist/",
};
function entityUrl(kind: McpEntityKind) {
	const prefix = MCP_ENTITY_URL_PREFIXES[kind];
	return z.string().regex(new RegExp(`^${prefix}${kind === "equipment" ? "(?!magic/)" : ""}[^\\s?#\\\\]+$`), `Используйте относительный URL вида ${prefix}идентификатор.`)
		.refine((value) => !value.split("/").some((part) => part === "." || part === ".."), "URL не должен содержать переходы между каталогами.");
}

const text = z.string();
const number = z.number().finite();

function referencePayload<Shape extends z.ZodRawShape>(kind: McpReferenceKind, schema: z.ZodObject<Shape>) {
	const { name: _name, source: _source, ...fields } = schema.shape;
	return z.strictObject({
		name: contentNameSchema,
		url: entityUrl(kind),
		source: contentSourceSchema,
		origin: z.enum(["remote", "manual"]).optional(),
		...fields,
	});
}

const raceBase = referencePayload("races", legacyReferencePayloadSchemas.race);
type RacePayload = z.infer<typeof raceBase> & { subraces?: RacePayload[] };
const race: z.ZodType<RacePayload> = raceBase.extend({ subraces: z.lazy(() => z.array(race)).optional() });
const notePath = text.refine((path) => !path.startsWith("/") && !path.includes("\\") && !path.includes(":") && !path.split("/").some((part) => part === ".." || part === "."), "Путь должен быть относительным путём заметки в vault.").nullable();
const media = { id: text.trim().min(1), name: text.trim().min(1), url: text.trim().min(1), source: contentSourceSchema.optional() };
const ref = text.min(1).nullable();
const sceneSide = z.enum(["left", "right", "top", "bottom"]);

/** Strict full-model schemas: SQL, file content and save context are never input fields. */
export const mcpEntitySchemas = {
	bestiary: referencePayload("bestiary", legacyReferencePayloadSchemas.monster),
	spellbook: referencePayload("spellbook", legacyReferencePayloadSchemas.spell),
	arsenal: referencePayload("arsenal", legacyReferencePayloadSchemas.weapon),
	armory: referencePayload("armory", legacyReferencePayloadSchemas.armor),
	equipment: referencePayload("equipment", legacyReferencePayloadSchemas.equipment),
	artifactory: referencePayload("artifactory", legacyReferencePayloadSchemas["magic-item"]),
	backgrounds: referencePayload("backgrounds", legacyReferencePayloadSchemas.background),
	feats: referencePayload("feats", legacyReferencePayloadSchemas.feat),
	races: race,
	track: z.strictObject({ ...media, url: entityUrl("track"), atmosphere: text, normalAudioId: ref.default(null), combatAudioId: ref.default(null), loop: z.boolean(),
		normalAudioPath: text.min(1).optional().describe("Путь существующего аудиофайла внутри vault. При наличии заменяет normalAudioId; файл регистрируется при сохранении трека."),
		combatAudioPath: text.min(1).optional().describe("Путь боевого аудиофайла внутри vault. При наличии заменяет combatAudioId; файл регистрируется при сохранении трека.") }),
	playlist: z.strictObject({ ...media, url: entityUrl("playlist"), atmosphere: text, items: z.array(z.strictObject({ id: text.min(1), trackId: text.min(1) })) }),
	scene: z.strictObject({ ...media, url: entityUrl("scene"), campaignName: text, notePath, trackId: ref }),
	adventure: z.strictObject({ ...media, url: entityUrl("adventure"), campaignName: text, notePath, playlistId: ref,
		scenes: z.array(z.strictObject({ id: text.min(1), position: z.strictObject({ x: number, y: number }) })),
		links: z.array(z.strictObject({ id: text.min(1), fromSceneId: text.min(1), toSceneId: text.min(1), fromSide: sceneSide.optional(), toSide: sceneSide.optional() })) }),
} satisfies Record<McpEntityKind, z.ZodType>;

const emptySource = { shortName: "HB", name: "Ручная запись", group: { name: "Homebrew", shortName: "HB" }, homebrew: true };
const emptyBase = { name: { rus: "Новая сущность", eng: "" }, source: emptySource };
const emptyType = { name: "" };
export const mcpEntityTemplates: Record<McpEntityKind, object> = {
	bestiary: { ...emptyBase, url: "/bestiary/manual-new-id", type: "", challengeRating: "0", id: 0, images: [] },
	spellbook: { ...emptyBase, url: "/spells/manual-new-id", level: 0, school: "", components: {}, range: "", duration: "", time: "", description: "" },
	arsenal: { ...emptyBase, url: "/weapons/manual-new-id", type: emptyType, damage: { type: "" }, price: "", weight: 0, properties: [] },
	armory: { ...emptyBase, url: "/armors/manual-new-id", type: emptyType, armorClass: "", price: "", weight: 0, description: "", duration: "" },
	equipment: { ...emptyBase, url: "/items/manual-new-id", description: "", categories: [] },
	artifactory: { ...emptyBase, url: "/items/magic/manual-new-id", type: emptyType, price: { dmg: null, xge: null }, rarity: { type: "", name: "", short: "" }, description: "" },
	backgrounds: { ...emptyBase, url: "/backgrounds/manual-new-id", skills: [], toolOwnership: "", equipments: [], startGold: 0, description: "" },
	feats: { ...emptyBase, url: "/feats/manual-new-id", requirements: "", description: "" },
	races: { ...emptyBase, url: "/races/manual-new-id", abilities: [], type: emptyType, description: "", size: "", speed: [], skills: [] },
	track: { id: "new-id", name: "Трек", url: "/track/new-id", atmosphere: "", normalAudioId: null, combatAudioId: null, loop: true },
	playlist: { id: "new-id", name: "Плейлист", url: "/playlist/new-id", atmosphere: "", items: [] },
	scene: { id: "new-id", name: "Сцена", url: "/scene/new-id", campaignName: "", notePath: null, trackId: null },
	adventure: { id: "new-id", name: "Приключение", url: "/adventure/new-id", campaignName: "", notePath: null, playlistId: null, scenes: [], links: [] },
};

export function getMcpEntitySchema(kind: McpEntityKind) {
	return { kind, schema: z.toJSONSchema(mcpEntitySchemas[kind]), template: structuredClone(mcpEntityTemplates[kind]),
		instructions: "Передавайте полную сущность. origin определяется сервером. Для update_entity передайте revision из get_entity; URL ручной сущности неизменяемый." + (kind === "track" ? " Можно указать normalAudioPath и/или combatAudioPath, например Music/adventure_begins_loop.mp3, вместо ID. Пути выбирайте из list_audio_assets; id: null означает, что файл ещё не зарегистрирован. Файлы регистрируются вместе с треком после подтверждения. При наличии пути соответствующий AudioId заменяется; для удаления привязки передайте AudioId: null без пути." : "") };
}

/** SQL adapters sometimes expose NULL for optional model fields. Normalize reads,
 * while keeping write schemas strict and preserving genuinely nullable fields. */
export function normalizeMcpReadEntity(kind: McpEntityKind, input: object): object {
	const result = normalizeReadFields(structuredClone(input), mcpEntitySchemas[kind]) as Record<string, unknown>;
	return kind === "bestiary" ? normalizeReadMonster(result) : result;
}
