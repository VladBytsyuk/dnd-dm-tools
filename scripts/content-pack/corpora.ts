import { EmptyFullCharacterSheet } from "../../src/domain/models/character/FullCharacterSheet";
import { byteArraySource } from "../../src/domain/content-pack";
import type { PackEntity, PackManifest } from "../../src/domain/content-pack";

export type Corpus = "book" | "campaign" | "small-assets";
export type PackInput = Parameters<typeof import("../../src/domain/content-pack").writePack>[0];

export function manifest(
    packId: string,
    ruleset: PackManifest["ruleset"] = "2024",
    dependencies: PackManifest["dependencies"] = [],
): PackManifest {
    return {
        format: "dnd-dm-tools-pack",
        formatVersion: 1,
        packId,
        version: 1,
        title: "Синтетический набор",
        ruleset,
        dependencies,
    };
}

function record<K extends PackEntity["kind"]>(
    packId: string,
    localId: string,
    kind: K,
    data: Extract<PackEntity, { kind: K }>["data"],
    sequence = 0,
): Extract<PackEntity, { kind: K }> {
    return {
        entityId: `${packId}:${localId}`,
        kind,
        name: { ru: `Запись ${sequence}`, en: `Record ${sequence}` },
        source: { name: "Синтетический источник", code: "SYN", pages: String(sequence % 300 + 1) },
        data,
    } as Extract<PackEntity, { kind: K }>;
}

const words = "магия лес река стены страж башня трава ловушка древняя путешествие проверка кубик туман встреча свет знание действие отряд тайник ступени огонь книга".split(" ");

function textGenerator() {
    let seed = 123456789;
    return (length: number) => Array.from({ length }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return words[(seed >>> 8) % words.length];
    }).join(" ");
}

export function makeCorpus(corpus: Corpus, audio: Uint8Array): PackInput {
    const prose = textGenerator();
    const pack = manifest(corpus);
    if (corpus === "book") {
        return {
            manifest: pack,
            entities: Array.from({ length: 6000 }, (_, i) =>
                record(corpus, `spell-${i}`, "spell", {
                    level: i % 10,
                    school: "Иллюзия",
                    components: { v: true, s: i % 2 === 1, m: i % 4 ? "" : "Перо" },
                    time: "Действие",
                    range: "30 футов",
                    duration: "Минута",
                    ritual: false,
                    concentration: i % 2 === 0,
                    description: prose(60),
                    upper: prose(12),
                    classes: [],
                    subclasses: [],
                }, i)),
        };
    }

    if (corpus === "small-assets") {
        const assets = new Map<string, ReturnType<typeof byteArraySource>>();
        const entities = Array.from({ length: 4000 }, (_, i) => {
            const id = `asset-${i}`;
            const bytes = new TextEncoder().encode(`${i}: ${prose(45)}`);
            assets.set(id, byteArraySource(bytes));
            return record(corpus, id, "asset", {
                fileName: `resource-${i}.txt`,
                mediaType: "text/plain",
                byteLength: bytes.length,
            }, i);
        });
        return { manifest: pack, entities, assets };
    }

    return campaign(corpus, pack, audio, audio, 800, false);
}

function campaign(
    packId: string,
    pack: PackManifest,
    normalAudio: Uint8Array,
    combatAudio: Uint8Array,
    sceneCount: number,
    example: boolean,
): PackInput {
    const prose = textGenerator();
    const entities: PackEntity[] = [];
    for (let i = 0; i < sceneCount; i++) {
        const localId = i === 0 && example ? "shared" : `scene-${i}`;
        const link = example ? "book-2024:shared" : `${packId}:scene-${(i + 1) % sceneCount}`;
        entities.push(
            record(packId, localId, "scene", {
                description: prose(20),
                noteId: `${packId}:note-${i}`,
                trackId: `${packId}:track-0`,
                encounterIds: [],
                ...(example ? { campaignName: "Тестовая кампания" } : {}),
            }, i),
            record(packId, `note-${i}`, "note", {
                markdown: `# Сцена ${i}\r\n\r\n${prose(example ? 6 : 270)}\n\n[Следующая](dnd:${link})` +
                    (example ? `\n\n![Фоновая дорожка](dnd:${packId}:asset-0)` : ""),
            }, i),
        );
    }
    entities.push(record(packId, "track-0", "track", {
        loop: true,
        normalAudioId: `${packId}:asset-0`,
        combatAudioId: `${packId}:asset-1`,
    }));

    const assets = new Map<string, ReturnType<typeof byteArraySource>>();
    [normalAudio, combatAudio].forEach((bytes, i) => {
        const localId = `asset-${i}`;
        entities.push(record(packId, localId, "asset", {
            fileName: `test-${i}.${example ? "wav" : "mp3"}`,
            mediaType: example ? "audio/wav" : "audio/mpeg",
            byteLength: bytes.length,
        }, i));
        assets.set(localId, byteArraySource(bytes));
    });
    return { manifest: pack, entities, assets };
}

function wave(frequency: number): Uint8Array {
    const sampleRate = 8000;
    const samples = 800;
    const bytes = new Uint8Array(44 + samples * 2);
    const view = new DataView(bytes.buffer);
    const text = new TextEncoder();
    bytes.set(text.encode("RIFF"), 0);
    view.setUint32(4, bytes.length - 8, true);
    bytes.set(text.encode("WAVEfmt "), 8);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    bytes.set(text.encode("data"), 36);
    view.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) {
        view.setInt16(44 + i * 2, Math.round(9000 * Math.sin(i * 2 * Math.PI * frequency / sampleRate)), true);
    }
    return bytes;
}

export function makeExamples(): PackInput[] {
    const books = (["2014", "2024"] as const).map(ruleset => {
        const packId = `book-${ruleset}`;
        return {
            manifest: manifest(packId, ruleset),
            entities: [record(packId, "shared", "spell", {
                level: 0,
                school: "Иллюзия",
                components: { v: true, s: false, m: "" },
                time: "Действие",
                range: "30 футов",
                duration: "Минута",
                concentration: false,
                ritual: false,
                description: "**Синтетическое заклинание**\r\n\r\nМерцает невидимый маяк.",
                upper: "",
                classes: [],
                subclasses: [],
            })],
        };
    });
    return [
        ...books,
        campaign(
            "campaign-2024",
            manifest("campaign-2024", "2024", [{ packId: "book-2024", title: "Синтетическая книга" }]),
            wave(220),
            wave(440),
            1,
            true,
        ),
        campaignExchangeExample(),
    ];
}

function campaignExchangeExample(): PackInput {
    const id = "campaign-exchange-2024";
    const title = "Туманный перевал";
    const pack = campaign(id, {
        ...manifest(id, "2024", [{ packId: "book-2024", title: "Синтетическая книга" }]),
        title, description: "Две сцены, повтор трека в плейлисте, снимок боя и локальный лист персонажа.",
    }, wave(220), wave(440), 2, true);
    const ref = (local: string) => `${id}:${local}`;
    const character = EmptyFullCharacterSheet();
    character.data.createdAt = "2024-01-01T00:00:00.000Z";
    character.data.name.value = "Ива";
    character.data.info.charClass.value = "Следопыт";
    character.data.info.classes = { name: "classes", value: [{ className: "Следопыт", subclassName: "Охотник", level: 3 }] };
    character.data.info.level.value = 3;
    character.data.vitality["hp-current"].value = 9;
    character.data.vitality["hp-max"].value = 12;
    const prefix = pack.entities.map(entity => {
        if (entity.kind === "scene") return { ...entity, name: { ru: entity.entityId === ref("shared") ? "У ворот" : "На перевале" },
            data: { ...entity.data, campaignName: title, encounterIds: entity.entityId === ref("shared") ? [ref("battle")] : [] } };
        if (entity.kind === "track") return { ...entity, name: { ru: "Сигналы перевала" }, data: { ...entity.data,
            atmosphere: "Короткие тестовые звуковые сигналы", loop: false,
        } };
        return entity;
    });
    const adventure = record(id, "adventure", "adventure", {
        campaignName: title, description: "На перевале ждёт разведчица. Встреча начинается у ворот.",
        noteId: ref("note-0"), playlistId: ref("playlist"),
        scenes: [{ sceneId: ref("shared"), x: 0, y: 0 }, { sceneId: ref("scene-1"), x: 360, y: 140 }],
        links: [{ edgeId: "to-pass", fromSceneId: ref("shared"), toSceneId: ref("scene-1"), fromSide: "right", toSide: "left" }],
    });
    const playlist = record(id, "playlist", "playlist", {
        atmosphere: "Предвестие грозы", items: [{ itemId: "approach", trackId: ref("track-0") }, { itemId: "return", trackId: ref("track-0") }],
    });
    const fight = record(id, "battle", "encounter", {
        round: 2, activeParticipantId: "scout", noteId: ref("note-0"),
        participants: [{ participantId: "scout", name: "Ива", side: "pc", initiative: 14, initiativeModifier: 2,
            armorClass: 13, passivePerception: 12, hpCurrent: 9, hpMax: 12, hpTemporary: 0, isDead: false,
            isConcentrating: false, characterSheetId: ref("scout"), conditions: [], spellSlots: [{ level: 1, total: 3, used: 1 }],
        }],
    });
    const sheet = record(id, "scout", "character-sheet", {
        tags: ["следопыт", "перевал"], character: character.data, disabledBlocks: character.disabledBlocks,
        edition: character.edition, version: character.version, spellIds: ["book-2024:shared"],
    });
    return { ...pack, entities: [
        ...prefix, { ...adventure, name: { ru: title } }, { ...playlist, name: { ru: "Плейлист перевала" } },
        { ...fight, name: { ru: "Схватка у ворот" } }, { ...sheet, name: { ru: "Ива" } },
    ] };
}
