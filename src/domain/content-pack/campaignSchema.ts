import { z } from "zod";
import { entityIdSchema, localIdSchema } from "./identity";

const nonBlank = z.string().regex(/\S/);
const count = z.int().nonnegative();
const round = z.int().positive();
function unique<T extends z.ZodType>(item: T, key: (value: z.infer<T>) => string | number) {
    return z.array(item).refine(values => new Set(values.map(key)).size === values.length, "Duplicate entry");
}

const side = z.enum(["left", "right", "top", "bottom"]);
export const adventureDataSchema = z.strictObject({
    description: z.string().optional(), campaignName: z.string().optional(),
    noteId: entityIdSchema.optional(), playlistId: entityIdSchema.optional(),
    scenes: unique(z.strictObject({ sceneId: entityIdSchema, x: z.number(), y: z.number() }), scene => scene.sceneId),
    links: unique(z.strictObject({
        edgeId: localIdSchema, fromSceneId: entityIdSchema, toSceneId: entityIdSchema,
        fromSide: side.optional(), toSide: side.optional(),
    }), link => link.edgeId),
}).superRefine(({ scenes, links }, ctx) => {
    const ids = new Set(scenes.map(scene => scene.sceneId));
    links.forEach((link, index) => {
        for (const field of ["fromSceneId", "toSceneId"] as const) {
            if (!ids.has(link[field])) ctx.addIssue({ code: "custom", path: ["links", index, field], message: "Scene is outside this adventure" });
        }
    });
});

export const playlistDataSchema = z.strictObject({
    atmosphere: z.string().optional(),
    items: unique(z.strictObject({ itemId: localIdSchema, trackId: entityIdSchema }), item => item.itemId),
});

const participantSchema = z.strictObject({
    participantId: localIdSchema, name: nonBlank, side: z.enum(["pc", "enemy", "neutral"]),
    initiative: z.number(), initiativeModifier: z.number(), armorClass: count, passivePerception: count,
    hpCurrent: count, hpTemporary: count, hpMax: count, isDead: z.boolean(),
    conditions: unique(z.strictObject({ conditionId: entityIdSchema, expiresOnRound: round.nullable() }), item => item.conditionId),
    spellSlots: unique(z.strictObject({ level: z.int().min(1).max(9), total: count, used: count }), item => item.level).optional(),
    resources: unique(z.strictObject({ resourceId: localIdSchema, name: nonBlank, total: count, used: count }), item => item.resourceId).optional(),
    monsterId: entityIdSchema.optional(), characterSheetId: entityIdSchema.optional(), imageId: entityIdSchema.optional(),
    isConcentrating: z.boolean().optional(), colorHex: z.string().regex(/^#[0-9a-fA-F]{6}(?![\s\S])/).optional(),
});

export const encounterDataSchema = z.strictObject({
    participants: unique(participantSchema, item => item.participantId),
    round: round.optional(), activeParticipantId: localIdSchema.optional(), noteId: entityIdSchema.optional(),
}).refine(data => data.activeParticipantId === undefined || data.participants.some(item => item.participantId === data.activeParticipantId),
    { path: ["activeParticipantId"], message: "Active participant is missing" });

const text = z.string();
const number = z.number();
const boolean = z.boolean();
const strings = z.array(text);
const dictionary = z.record(text, z.json());
const value = <T extends z.ZodType>(schema: T) => z.strictObject({ value: schema });
const field = <T extends z.ZodType>(schema: T) => z.strictObject({ name: text, value: schema, code: text.optional() });
const textValue = value(text);
const numberValue = value(number);
const namedText = field(text);
const ability = z.enum(["str", "dex", "con", "int", "wis", "cha"]);
const skillNames = z.enum(["acrobatics", "animal handling", "arcana", "athletics", "deception", "history", "insight",
    "intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion", "religion",
    "sleight of hand", "stealth", "survival"]);
const textSectionNames = z.enum(["attacks", "traits", "features", "feats", "equipment", "items", "appearance", "background",
    "allies", "personality", "ideals", "bonds", "flaws", "quests", "notes-1", "notes-2", "notes-3", "notes-4", "notes-5", "notes-6", "prof"]);
const editorNode = z.strictObject({
    type: text, text: text.optional(), attrs: dictionary.optional(),
    marks: z.array(z.strictObject({ type: text, attrs: dictionary.optional() })).optional(),
    get content(): z.ZodOptional<z.ZodArray<typeof editorNode>> { return z.array(editorNode).optional(); },
});
const textField = z.strictObject({
    value: z.strictObject({ id: text, data: editorNode }), isHidden: boolean.optional(),
});
const slots = { slotCountOverride: number.nullable(), slotsUsed: z.array(boolean) };
const spellEntry = z.strictObject({
    id: text, name: text, level: number, preparationState: z.enum(["none", "prepared", "always"]),
    linkedSpellUrl: text.optional(), spellId: entityIdSchema.optional(),
});
export const characterDataSchema = z.strictObject({
    isDefault: boolean, jsonType: z.literal("character"), template: text, name: textValue,
    info: z.strictObject({
        charClass: namedText, charSubclass: namedText, classes: field(z.array(z.strictObject({
            className: text, subclassName: text.optional(), level: number,
            classId: entityIdSchema.optional(), subclassId: entityIdSchema.optional(),
        }))).optional(),
        level: field(number), background: namedText, playerName: namedText, race: namedText,
        alignment: namedText, experience: namedText, size: textValue,
    }),
    subInfo: z.strictObject({ age: namedText, height: namedText, weight: namedText, eyes: namedText, skin: namedText, hair: namedText }),
    spellsInfo: z.strictObject({ base: namedText, save: namedText, mod: namedText }),
    spells: z.strictObject({
        baseAbilityCode: z.union([z.literal(""), ability]), saveDcOverride: number.nullable(),
        attackBonusOverride: number.nullable(), preparedSpellLimitOverride: number.nullable(),
        levels: z.record(z.enum(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]),
            z.strictObject({ ...slots, level: number, spells: z.array(spellEntry) })),
        pact: z.strictObject({ ...slots, slotLevel: number }).nullable(),
    }),
    spellsPact: dictionary, proficiency: number,
    stats: z.record(ability, z.strictObject({ name: text, score: number, modifier: number })),
    saves: z.record(ability, z.strictObject({ name: text, isProf: boolean })),
    skills: z.record(skillNames, z.strictObject({ baseStat: ability, name: text, isProf: number.optional() })),
    vitality: z.strictObject({
        "hp-dice-current": numberValue, "hp-dice-multi": value(z.record(text, z.strictObject({ current: number, total: number }))),
        ac: numberValue, shield: z.strictObject({ mod: number, value: boolean }), speed: numberValue, initiative: numberValue,
        "hp-max": numberValue, "hp-max-bonus": numberValue, "hit-die": textValue, isDying: boolean,
        "hp-current": numberValue, "hp-temp": numberValue, "death-saves-success": numberValue, "death-saves-fail": numberValue,
        "proficiency-bonus": numberValue, "passive-perception": numberValue, darkvision: numberValue,
    }),
    attunementsList: z.array(z.strictObject({ id: text, checked: boolean, value: text })),
    equipmentList: z.array(z.strictObject({
        id: text, name: textValue, onCharacter: boolean, isMagic: boolean, isAttuned: boolean,
        linkedUrl: text.optional(), linkedType: z.enum(["armor", "item", "artifact"]).optional(), equipmentId: entityIdSchema.optional(),
        notes: textValue, notesVisibility: boolean,
    })).optional(),
    weaponsList: z.array(z.strictObject({
        id: text, name: textValue, mod: textValue, dmg: textValue, dmgType: textValue.optional(),
        additionalDamage: z.array(z.strictObject({ id: text, dice: textValue, type: textValue })).optional(),
        isProf: boolean, modBonus: numberValue, abilityMod: text.optional(), notes: textValue,
        notesVisibility: boolean, weaponId: entityIdSchema.optional(),
    })),
    weapons: dictionary,
    proficiencies: z.strictObject({
        armor: z.strictObject({ light: boolean, medium: boolean, heavy: boolean, shield: boolean }),
        weapons: textValue, languages: textValue, tools: textValue, other: textValue,
    }),
    text: z.record(textSectionNames, textField),
    coins: z.strictObject({ gp: numberValue, sp: numberValue, cp: numberValue, pp: numberValue, ep: numberValue, total: numberValue }),
    resources: dictionary, bonusesSkills: dictionary, bonusesStats: dictionary, conditions: strings,
    avatar: z.strictObject({ jpeg: text.optional(), webp: text.optional() }).optional(), createdAt: text,
});

const ids = unique(entityIdSchema, id => id).meta({ uniqueItems: true }).optional();
const characterSheetFields = {
    tags: unique(nonBlank, tag => tag).meta({ uniqueItems: true }),
    portraitId: entityIdSchema.optional(), classIds: ids, subclassIds: ids, raceId: entityIdSchema.optional(),
    subraceId: entityIdSchema.optional(), backgroundId: entityIdSchema.optional(), spellIds: ids, equipmentIds: ids,
    conditionIds: ids,
    disabledBlocks: z.strictObject({
        "info-left": strings, "info-right": strings, "subinfo-left": strings, "subinfo-right": strings,
        "notes-left": strings, "notes-right": strings, _id: text,
    }).optional(),
    spells: z.strictObject({ mode: text, prepared: z.array(z.json()), book: z.array(z.json()) }).optional(),
    edition: text.optional(), version: text.optional(),
};
const externalLssId = text.regex(/^[0-9a-fA-F]{24}(?![\s\S])/);
export const characterSheetDataSchema = z.union([
    z.strictObject({ ...characterSheetFields, character: characterDataSchema, externalLssId: externalLssId.optional() }),
    z.strictObject({ ...characterSheetFields, character: z.never().optional(), externalLssId }),
]);
