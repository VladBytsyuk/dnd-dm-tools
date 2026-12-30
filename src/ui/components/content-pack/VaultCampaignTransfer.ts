import { parseYaml, type App, type TFile } from "obsidian";
import { applyTextEdits, linkDestinationEdits, markdownNodes } from "../../../domain/content-pack/markdown";
import type { TextEdit } from "../../../domain/content-pack/markdown";
import { entityIdSchema, packEntitySchema, packLimits, type PackEntity } from "../../../domain/content-pack";
import { referencesOf } from "../../../domain/content-pack/references";
import type DndStatblockPlugin from "../../../main";
import type { EncounterRuntimeState } from "../../../domain/models/encounter/EncounterManager";
import type { ContentPackService } from "../../../data/content-pack/service";
import { extractLssCharacterId } from "../../../data/services/LssCharacterSheetService";
import { baseDmScreenItems } from "../../../assets/data/dm_screen";
import { mediaSnapshotState, parseMediaSnapshot } from "../../../domain/models/media/MediaSnapshot";
import type { MediaState } from "../../../domain/models/media/MediaState";
import { mediaItems } from "../../../domain/models/media/MediaLibrary";

export interface TransferChoice { id: string; label: string }
export interface TransferPreview {
    entities: PackEntity[];
    bytes: Map<string, Uint8Array>;
    links: string[];
    skipped: string[];
}
type EncounterData = Extract<PackEntity, { kind: "encounter" }>["data"];

const mime: Record<string, string> = {
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
    flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac", webm: "audio/webm", aiff: "audio/aiff",
    png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    avif: "image/avif", svg: "image/svg+xml", pdf: "application/pdf", mp4: "video/mp4",
};
export function mimeFromFileName(name: string): string {
    return mime[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

const fileName = (path: string) => path.split("/").pop() || path;
const localName = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "").slice(0, 76);

export async function transferChoices(app: App, plugin?: DndStatblockPlugin): Promise<TransferChoice[]> {
    const choices = app.vault.getMarkdownFiles().map(file => ({ id: `note:${file.path}`, label: `Заметка · ${file.path}` }));
    if (!plugin) return choices;
    for (const { mediaRoute, record } of mediaItems(plugin.getMediaState())) {
        const label = { adventure: "Приключение", scene: "Сцена", playlist: "Плейлист", track: "Трек" }[mediaRoute.kind];
        choices.push({ id: `${mediaRoute.kind}:${record.id}`, label: `${label} · ${record.name}` });
    }
    const battle = plugin.getEncounterManager().current;
    if (battle.encounter.participants.length) choices.push({ id: "encounter:current", label: `Текущий бой · ${battle.encounter.name || "Без названия"}` });
    for (const sheet of await plugin.characterSheetFeature?.repository?.getAllSmallItems() ?? []) {
        choices.push({ id: `sheet:${sheet.url}`, label: `Лист персонажа · ${sheet.name.rus || sheet.name.eng}` });
    }
    return choices;
}

export async function previewVaultTransfer(app: App, service: ContentPackService, selected: readonly string[], plugin?: DndStatblockPlugin): Promise<TransferPreview> {
    const entities = new Map<string, PackEntity>();
    const pending = new Map<string, Promise<string>>();
    const bytes = new Map<string, Uint8Array>();
    const links: string[] = [];
    const skipped = new Set<string>();
    const prefix = `transfer-${crypto.randomUUID()}`;
    const ids = new Map<string, string>();
    const used = new Set<string>();
    const key = (type: string, value: string) => `${type}:${value}`;
    function transferId(type: string, value: string): string {
        const entry = key(type, value);
        const existing = ids.get(entry);
        if (existing) return existing;
        const base = `${type}-${localName(fileName(value)) || "file"}`;
        let local = base;
        for (let i = 2; used.has(local); i++) local = `${base}-${i}`;
        used.add(local);
        const id = `${prefix}:${local}`;
        ids.set(entry, id);
        return id;
    }

    function add(entity: PackEntity): PackEntity {
        const value = packEntitySchema.parse(entity);
        entities.set(value.entityId, value);
        return value;
    }

    function fileAt(path: string): TFile | null {
        return app.vault.getFileByPath(path);
    }

    function asset(file: TFile, alias = file.name, expected?: string): Promise<string> {
        if (file.stat?.size > packLimits.assetBytes) throw new Error(`Вложение превышает предел пакета: ${file.path}`);
        const entityId = transferId("asset", file.path);
        const old = pending.get(entityId);
        if (old) return old;
        const mediaType = mimeFromFileName(file.name);
        if (expected && !mediaType.startsWith(expected + "/")) {
            throw new Error(`Неподходящий формат вложения: ${file.path} (${mediaType})`);
        }
        const read = app.vault.readBinary(file).then(buffer => {
            const data = new Uint8Array(buffer);
            if (data.length > packLimits.assetBytes) throw new Error(`Вложение превышает предел пакета: ${file.path}`);
            const displayName = media?.audioFiles.find(item => item.path === file.path)?.alias ?? alias;
            add({ entityId, kind: "asset", name: { ru: displayName }, data: { fileName: file.name, mediaType, byteLength: data.length } });
            bytes.set(entityId, data);
            return entityId;
        });
        pending.set(entityId, read);
        return read;
    }

    function inlineImage(value: string, label: string): string | undefined {
        const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
        if (!match) return;
        const [, mediaType, encoded] = match;
        if (encoded.length * 3 / 4 > packLimits.assetBytes) throw new Error(`Изображение превышает предел пакета: ${label}`);
        const id = transferId("image", value);
        if (!bytes.has(id)) {
            const data = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
            const fileName = `${label}.${mediaType.split("/")[1].toLowerCase()}`;
            add({ entityId: id, kind: "asset", name: { ru: label }, data: { fileName, mediaType: mediaType.toLowerCase(), byteLength: data.length } });
            bytes.set(id, data);
        }
        return id;
    }

    function linkFile(raw: string, source: string): { file?: TFile; suffix: string } {
        const [path, ...fragment] = raw.split("#");
        const suffix = fragment.length ? `#${encodeURIComponent(decode(fragment.join("#")))}` : "";
        const decoded = decode(path);
        if (!decoded || decoded.includes("\\") || decoded.includes("\0")) return { suffix };
        const root = decoded.startsWith("/") || decoded.startsWith("./") || decoded.startsWith("../");
        const parts = decoded.startsWith("/") ? [] : source.split("/").slice(0, -1);
        for (const part of decoded.split("/")) {
            if (part === "..") {
                if (!parts.length) return { suffix };
                parts.pop();
            } else if (part && part !== ".") parts.push(part);
        }
        const normalized = parts.join("/");
        return {
            file: fileAt(normalized) ?? fileAt(normalized + ".md")
                ?? (!root ? app.metadataCache.getFirstLinkpathDest(decoded, source) ?? undefined : undefined),
            suffix,
        };
    }

    async function htmlAttachments(html: string, source: string): Promise<string> {
        const edits: TextEdit[] = [];
        for (const match of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<[a-z][\w:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
            if (match[0].startsWith("<!--")) continue;
            const template = document.createElement("template");
            template.innerHTML = match[0];
            const element = template.content.firstElementChild;
            if (!element) continue;
            const src = element.getAttribute("src");
            if (element.tagName === "IMG" && src) {
                const inline = inlineImage(src, element.getAttribute("alt") || fileName(source));
                const link = inline ? `dnd:${inline}` : await linkFor(src, source);
                const srcset = element.getAttribute("srcset");
                if (srcset) skipped.add(`${source} → img srcset: ${srcset}`);
                if (link) {
                    const start = match.index!;
                    edits.push({ start, end: start + match[0].length,
                        text: `\n\n![${markdownLabel(element.getAttribute("alt") || readableDestination(src))}](${link})\n\n` });
                }
                continue;
            }
            for (const attr of ["src", "srcset", "href", "poster", "data"]) {
                const path = element.getAttribute(attr);
                if (path && !/^(?:#|https?:|mailto:|data:)/i.test(path)) {
                    skipped.add(`${source} → HTML ${element.tagName.toLowerCase()} ${attr}: ${path}`);
                }
            }
        }
        return applyTextEdits(html, edits);
    }

    let catalog: PackEntity[] | undefined;
    function catalogId(url: string | undefined, kinds: readonly PackEntity["kind"][]): string | undefined {
        if (!url) return;
        const id = url.replace(/^dnd:/, "");
        if (entityIdSchema.safeParse(id).success) return id;
        const legacy = legacyRoute(id);
        if (!legacy) return;
        const allowed = legacy.kinds.filter(kind => kinds.includes(kind));
        if (!allowed.length) return;
        if (allowed.includes("character-sheet") && selected.includes(key("sheet", id))) return transferId("sheet", id);
        const local = mediaChoices.find(item => allowed.includes(item.mediaRoute.kind) && item.record.url === id
            && activeMedia.has(key(item.mediaRoute.kind, item.record.id)));
        if (local) return transferId(local.mediaRoute.kind, local.record.id);
        catalog ??= service.list();
        const matches = catalog.filter(entity => allowed.includes(entity.kind) &&
            [entity.entityId.split(":")[1], entity.name.en, entity.name.ru, entity.kind === "condition" ? entity.data.code : undefined]
                .some(value => value && legacyName(value) === legacy.slug));
        if (matches.length === 1) return matches[0].entityId;
    }

    async function linkFor(raw: string, source: string): Promise<string | null | undefined> {
        if (!raw || raw.startsWith("#")) return;
        const explicit = raw.startsWith("dnd:");
        const destination = explicit ? raw.slice(4) : raw;
        const hash = destination.indexOf("#");
        const target = hash < 0 ? destination : destination.slice(0, hash);
        const fragment = hash < 0 ? "" : `#${encodeURIComponent(decode(destination.slice(hash + 1)))}`;
        const legacy = legacyRoute(target);
        if (explicit && entityIdSchema.safeParse(target).success) {
            links.push(`${source} → ${target}`);
            return `dnd:${target}${fragment}`;
        }
        if (legacy) {
            const id = catalogId(target, legacy.kinds)
                ?? (legacy.kinds.includes("condition") ? conditionId(target, source) : undefined);
            if (id) {
                links.push(`${source} → ${target} → ${id}`);
                return `dnd:${id}${fragment}`;
            }
        }
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(destination)) {
            if (explicit || /^(?:obsidian|file):/i.test(destination)) skipped.add(`${source} → ${raw}`);
            return explicit ? null : undefined;
        }
        const { file, suffix } = linkFile(destination, source);
        if (!file || (file.extension === "md" && !notePaths.has(file.path))) {
            skipped.add(`${source} → ${raw}`);
            return explicit || legacy ? null : undefined;
        }
        const id = file.extension === "md" ? transferId("note", file.path) : await asset(file);
        links.push(`${source} → ${file.path}${suffix}`);
        return `dnd:${id}${suffix}`;
    }

    function conditionId(url: string, owner: string): string | undefined {
        const existing = catalogId(url, ["condition"]);
        if (existing) return existing;
        const local = baseDmScreenItems.flatMap(group => group.children ?? []).find(item => item.url === url.replace(/^dnd:/, ""));
        if (!local || !/^\/screens\//.test(url.replace(/^dnd:/, "")) || local.group !== "Состояния") {
            skipped.add(`${owner} → ${url}`);
            return;
        }
        const id = transferId("condition", local.url);
        if (!entities.has(id)) {
            const description = local.description ?? (local.url === "/screens/unconscious"
                ? "Существо без сознания, не может действовать и не воспринимает окружающее." : undefined);
            add({ entityId: id, kind: "condition", name: { ru: local.name.rus, en: local.name.eng }, data: {
                order: local.order, description, icon: local.icon, group: local.group, code: fileName(local.url),
            }, source: { name: local.source.name, code: local.source.shortName } });
        }
        return id;
    }

    async function encounter(state: EncounterRuntimeState, origin: string, inNote?: TFile): Promise<string> {
        const entityId = transferId("encounter", origin);
        const participants: EncounterData["participants"] = [];
        const usedIds = new Set<string>();
        const localParticipantId = (id: number, position: number) => {
            const base = Number.isSafeInteger(id) && id >= 0 ? String(id) : `participant-${position + 1}`;
            let candidate = base;
            for (let suffix = 2; usedIds.has(candidate); suffix++) candidate = `${base}-${suffix}`;
            usedIds.add(candidate);
            return candidate;
        };
        for (const [i, p] of state.encounter.participants.entries()) {
            const { id, url, imageUrl, owlbearItemId: _token, conditions, spellSlots, resources, ...stats } = p;
            const linkedId = catalogId(url, ["monster", "character-sheet"]);
            const localSheet = url && selected.includes(key("sheet", url.replace(/^dnd:/, "")));
            const linkedKind = localSheet ? "character-sheet" : linkedId ? service.entityKind(linkedId) : undefined;
            const monsterId = linkedKind === "monster" ? linkedId : undefined;
            const characterSheetId = linkedKind === "character-sheet" ? linkedId : undefined;
            if (url && !monsterId && !characterSheetId) skipped.add(`${state.encounter.name || origin} · ${p.name} → ${url}`);
            let imageId = catalogId(imageUrl, ["asset"]);
            if (!imageId && imageUrl) {
                const image = fileAt(imageUrl);
                imageId = image ? await asset(image, image.name, "image") : inlineImage(imageUrl, p.name);
                if (!imageId) skipped.add(`${state.encounter.name || origin} → ${imageUrl}`);
            }
            const resourceIds = new Set<string>();
            participants.push({
                ...stats, participantId: localParticipantId(id, i), monsterId, characterSheetId, imageId,
                conditions: [...new Map((conditions ?? []).flatMap(c => {
                    const id = conditionId(c.url, `${state.encounter.name || origin} · ${p.name}`);
                    return id ? [[id, { conditionId: id, expiresOnRound: c.expiresOnRound }] as const] : [];
                })).values()],
                spellSlots, resources: resources?.map(({ id, ...resource }, index) => {
                    const base = localName(id) || `resource-${index + 1}`;
                    let resourceId = base;
                    for (let suffix = 2; resourceIds.has(resourceId); suffix++) resourceId = `${base}-${suffix}`;
                    resourceIds.add(resourceId);
                    return { ...resource, resourceId };
                }),
            });
        }
        const activeParticipantId = state.activeParticipantIndex === null ? undefined : participants[state.activeParticipantIndex]?.participantId;
        add({ entityId, kind: "encounter", name: { ru: state.encounter.name || "Встреча" }, data: {
            participants, round: state.round, activeParticipantId, noteId: inNote && transferId("note", inNote.path),
        } });
        return entityId;
    }

    const notePaths = new Set(selected.flatMap(choice => choice.startsWith("note:") ? [choice.slice(5)] : []));
    const media = plugin?.getMediaState();
    const mediaChoices = media ? mediaItems(media) : [];
    const activeMedia = new Set(selected.filter(choice => mediaChoices.some(item => key(item.mediaRoute.kind, item.record.id) === choice)));
    const noteEncounters = new Map<string, string[]>();
    const blockReferences = new Map<string, { id: string; label: string }>();
    const mediaGroups: { state: MediaState; choices: ReturnType<typeof mediaItems>; active: Set<string>; origin: string; source?: string }[] = [];
    if (media) mediaGroups.push({ state: media, choices: mediaChoices, active: activeMedia, origin: "" });
    const mediaId = (origin: string, type: string, id: string) => transferId(type, origin ? `${origin}/${id}` : id);

    function pathInside(source: string | undefined, path: string): TFile | undefined {
        return fileAt(path) ?? (source ? linkFile(path, source).file : undefined);
    }

    function addMediaNotes(group: typeof mediaGroups[number]) {
        for (const choice of group.active) {
            const item = group.choices.find(item => key(item.mediaRoute.kind, item.record.id) === choice)!.record;
            if ("scenes" in item) for (const scene of item.scenes) group.active.add(key("scene", scene.id));
            if ("playlistId" in item && item.playlistId) group.active.add(key("playlist", item.playlistId));
            if ("items" in item) for (const track of item.items) group.active.add(key("track", track.trackId));
            if ("trackId" in item && item.trackId) group.active.add(key("track", item.trackId));
            if ("notePath" in item && item.notePath) {
                const file = pathInside(group.source, item.notePath);
                if (file?.extension === "md") notePaths.add(file.path);
                else skipped.add(`${group.source ?? item.name} → ${item.notePath}`);
            }
        }
    }

    for (const group of mediaGroups) addMediaNotes(group);

    // Discover the notes owned by media snapshots before resolving any links between notes.
    const notes = new Map<string, { file: TFile; markdown: string; nodes: ReturnType<typeof markdownNodes> }>();
    for (const path of notePaths) {
        const file = fileAt(path);
        if (!file || file.extension !== "md") throw new Error(`Заметка недоступна: ${path}`);
        const markdown = await app.vault.read(file);
        const nodes = markdownNodes(markdown);
        notes.set(path, { file, markdown, nodes });
        for (const node of nodes) {
            if (node.type !== "code" || !node.lang || !mediaBlockKinds.has(node.lang)) continue;
            const origin = `${file.path}:${node.position?.start.offset}`;
            try {
                const snapshot = parseMediaSnapshot(JSON.stringify(parseYaml(node.value)));
                if (snapshot.kind !== node.lang) throw new Error();
                const { media, route } = mediaSnapshotState(snapshot);
                const choices = mediaItems(media);
                const root = choices.find(item => item.mediaRoute.kind === route.kind && item.record.id === route.id);
                if (!root) throw new Error();
                const group = { state: media, choices, active: new Set([key(route.kind, route.id)]), origin, source: file.path };
                addMediaNotes(group);
                mediaGroups.push(group);
                blockReferences.set(origin, { id: mediaId(origin, route.kind, route.id), label: root.record.name });
            } catch {
                skipped.add(`${file.path} → блок ${node.lang} (${node.position?.start.line ?? "?"})`);
            }
        }
    }

    for (const [path, { file, markdown, nodes }] of notes) {
        const edits: TextEdit[] = [];
        const resolved = new Map<string, string | null>();
        const unavailableDefinitions = new Set<string>();
        for (const node of nodes) {
            if (node.type === "link" || node.type === "image" || node.type === "definition") {
                if (!resolved.has(node.url)) {
                    const replacement = await linkFor(node.url, file.path);
                    resolved.set(node.url, replacement === undefined ? node.url : replacement);
                }
                if (node.type === "definition" && resolved.get(node.url) === null) unavailableDefinitions.add(node.identifier);
            }
        }
        edits.push(...linkDestinationEdits(markdown, url => resolved.get(url) ?? undefined, nodes));
        for (const node of nodes) {
            const start = node.position?.start.offset;
            const end = node.position?.end.offset;
            if (start === undefined || end === undefined) continue;
            const direct = (node.type === "link" || node.type === "image" || node.type === "definition") && resolved.get(node.url) === null;
            const indirect = (node.type === "linkReference" || node.type === "imageReference") && unavailableDefinitions.has(node.identifier);
            if (!direct && !indirect) continue;
            if ((node.type === "link" || node.type === "linkReference") && markdown[start] === "[") {
                const labelStart = node.children[0]?.position?.start.offset;
                const labelEnd = node.children[node.children.length - 1]?.position?.end.offset;
                if (labelStart !== undefined && labelEnd !== undefined) {
                    // Remove the link wrappers so edits within its label, including image URLs, still apply.
                    edits.push({ start, end: labelStart, text: "" }, { start: labelEnd, end, text: "" });
                    continue;
                }
            }
            edits.push({ start, end, text: node.type === "definition" ? "" : markdownLabel(readableLabel(node) || "Ссылка") });
        }
        const protectedSpans = nodes.filter(node => ["code", "inlineCode", "html", "link", "image", "definition", "linkReference", "imageReference"].includes(node.type))
            .map(node => [node.position?.start.offset ?? 0, node.position?.end.offset ?? 0]);
        for (const match of markdown.matchAll(/(!?)\[\[([^\[\]\n]+)\]\]/g)) {
            const start = match.index!;
            const end = start + match[0].length;
            if (protectedSpans.some(([left, right]) => start < right && end > left) || escaped(markdown, start)) continue;
            const [destination, label] = match[2].split("|", 2);
            const url = await linkFor(destination.trim(), file.path);
            if (url !== undefined) edits.push({ start, end, text: url === null ? markdownLabel(label ?? destination)
                : `${match[1]}[${markdownLabel(label ?? destination)}](${url})` });
        }
        for (const node of nodes) {
            const start = node.position?.start.offset;
            const end = node.position?.end.offset;
            if (start === undefined || end === undefined) continue;
            if (node.type === "html") {
                const text = await htmlAttachments(node.value, file.path);
                if (text !== node.value) edits.push({ start, end, text });
            }
            if (node.type !== "code" || !node.lang) continue;
            const origin = `${file.path}:${start}`;
            let replacement = blockReferences.get(origin);
            if (node.lang === "encounter") {
                try {
                    const value = parseYaml(node.value) as EncounterRuntimeState["encounter"];
                    if (!value || typeof value.name !== "string" || !Array.isArray(value.participants)) throw new Error();
                    const id = await encounter({ encounter: value, activeParticipantIndex: null, round: 1 }, origin, file);
                    const list = noteEncounters.get(file.path) ?? [];
                    list.push(id);
                    noteEncounters.set(file.path, list);
                    replacement = { id, label: value.name || "Встреча" };
                } catch {
                    skipped.add(`${file.path} → блок encounter (${node.position?.start.line ?? "?"})`);
                }
            } else if (referenceBlockKinds[node.lang]) {
                try {
                    const value = parseYaml(node.value) as { name?: { rus?: string; eng?: string }; url?: string };
                    const candidate = value?.url ?? value?.name?.rus;
                    const id = catalogId(candidate, referenceBlockKinds[node.lang]);
                    if (!id) throw new Error(candidate);
                    replacement = { id, label: value.name?.eng || readableDestination(candidate ?? id) };
                } catch (error) {
                    skipped.add(`${file.path} → блок ${node.lang} (${node.position?.start.line ?? "?"})${error instanceof Error && error.message ? ` · ${error.message}` : ""}`);
                }
            }
            if (replacement) edits.push({ start, end, text: `[${markdownLabel(replacement.label)}](dnd:${replacement.id})` });
        }
        add({ entityId: transferId("note", path), kind: "note", name: { ru: file.basename }, data: { markdown: applyTextEdits(markdown, edits) } });
    }
    if (selected.includes("encounter:current") && plugin) await encounter(plugin.getEncounterManager().current, "current");
    if (plugin) for (const choice of selected.filter(item => item.startsWith("sheet:"))) {
        const url = choice.slice(6);
        const sheet = await plugin.characterSheetFeature?.repository?.getFullItemByUrl(url);
        if (!sheet) throw new Error(`Лист недоступен: ${url}`);
        const character = structuredClone(sheet.data);
        const owner = sheet.name.rus || sheet.name.eng || "Персонаж";
        function linked(url: string | undefined, label: string, kinds: PackEntity["kind"][]) {
            const id = catalogId(url, kinds);
            if (url && !id) skipped.add(`${owner} · ${label} → ${url}`);
            return id;
        }
        const packCharacter = {
            ...character,
            equipmentList: character.equipmentList?.map(item => ({ ...item,
                equipmentId: linked(item.linkedUrl, item.name.value, ["weapon", "armor", "equipment", "magic-item"]),
            })),
        };
        const matched = packEntitySchema.parse({
            entityId: transferId("sheet", url), kind: "character-sheet", name: {
                ru: sheet.name.rus || sheet.data.name.value || "Персонаж", ...(sheet.name.eng && { en: sheet.name.eng }),
            }, data: {
                tags: [...new Set(sheet.tags.filter(tag => /\S/.test(tag)))], character: packCharacter,
                edition: sheet.edition, version: sheet.version, spells: sheet.spells, disabledBlocks: sheet.disabledBlocks,
                externalLssId: url.startsWith("/character-sheets/") ? extractLssCharacterId(url) ?? undefined : undefined,
                conditionIds: character.conditions.length ? [...new Set(character.conditions.flatMap(url => conditionId(url, owner) ?? []))] : undefined,
            },
        });
        if (matched.kind !== "character-sheet") throw new Error("Некорректный лист персонажа.");
        for (const level of Object.values(matched.data.character?.spells.levels ?? {})) {
            for (const spell of level.spells) spell.spellId = linked(spell.linkedSpellUrl, spell.name, ["spell"]);
        }
        const avatar = character.avatar?.webp ?? character.avatar?.jpeg;
        if (avatar) {
            const image = fileAt(avatar);
            const portableId = catalogId(avatar, ["asset"]) ?? (image ? await asset(image, image.name, "image")
                : inlineImage(avatar, matched.name.ru ?? matched.name.en ?? "Портрет"));
            if (portableId) matched.data.portraitId = portableId;
            else skipped.add(`${sheet.name.rus || sheet.name.eng} → ${avatar}`);
        }
        add(matched);
    }

    for (const group of mediaGroups) {
        const idFor = (type: string, id: string) => mediaId(group.origin, type, id);
        for (const choice of group.active) {
            const { mediaRoute: { kind }, record } = group.choices.find(item => key(item.mediaRoute.kind, item.record.id) === choice)!;
            const entityId = idFor(kind, record.id);
            const candidateNote = "notePath" in record && record.notePath ? pathInside(group.source, record.notePath) : undefined;
            const portableNote = candidateNote && notes.has(candidateNote.path) ? candidateNote : undefined;
            const name = { ru: record.name };
            const source = record.source?.name.trim() ? { name: record.source.name, code: record.source.shortName || undefined,
                group: record.source.group && { name: record.source.group.name, code: record.source.group.shortName }, homebrew: record.source.homebrew } : undefined;
            if ("scenes" in record) {
                const links = record.links.map((link, index) => ({
                    edgeId: uniqueLocalId(record.links.map(link => link.id), index, "edge"),
                    fromSceneId: idFor("scene", link.fromSceneId), toSceneId: idFor("scene", link.toSceneId),
                    fromSide: link.fromSide, toSide: link.toSide,
                }));
                add({ entityId, name, source, kind: "adventure", data: {
                    campaignName: record.campaignName, noteId: portableNote && transferId("note", portableNote.path),
                    playlistId: record.playlistId ? idFor("playlist", record.playlistId) : undefined,
                    scenes: record.scenes.map(({ id, position }) => ({ sceneId: idFor("scene", id), ...position })), links,
                } });
            } else if ("items" in record) {
                add({ entityId, name, source, kind: "playlist", data: { atmosphere: record.atmosphere,
                    items: record.items.map((item, index) => ({ itemId: uniqueLocalId(record.items.map(item => item.id), index, "item"),
                        trackId: idFor("track", item.trackId) })),
                } });
            } else if ("normalAudioId" in record) {
                const audio = async (id: string | null) => {
                    if (!id) return;
                    const current = group.state.audioFiles.find(item => item.id === id);
                    const file = current && pathInside(group.source, current.path);
                    if (!file) {
                        if (!group.source) throw new Error(`Аудиофайл недоступен: ${current?.path ?? id}`);
                        skipped.add(`${group.source} → ${current?.path ?? id}`);
                        return;
                    }
                    return asset(file, current?.alias, "audio");
                };
                add({ entityId, name, source, kind: "track", data: { atmosphere: record.atmosphere, loop: record.loop,
                    normalAudioId: await audio(record.normalAudioId), combatAudioId: await audio(record.combatAudioId),
                } });
            } else {
                add({ entityId, name, source, kind: "scene", data: {
                    campaignName: record.campaignName, noteId: portableNote && transferId("note", portableNote.path),
                    trackId: record.trackId ? idFor("track", record.trackId) : undefined,
                    encounterIds: portableNote ? noteEncounters.get(portableNote.path) ?? [] : [],
                } });
            }
        }

    }

    const names = new Map([...entities].map(([id, entity]) => [id, entity.name.ru ?? entity.name.en ?? id]));
    for (const entity of entities.values()) {
        for (const ref of referencesOf(entity).filter(ref => !ref.role.startsWith("markdown."))) {
            links.push(`${names.get(entity.entityId)} → ${names.get(ref.targetId) ?? ref.targetId}`);
        }
    }
    return { entities: [...entities.values()], bytes, links, skipped: [...skipped] };
}

function uniqueLocalId(values: string[], index: number, prefix: string): string {
    const original = values[index];
    if (/^[a-z0-9][a-z0-9._-]{0,95}$/.test(original)) return original;
    let candidate = `${prefix}-${index + 1}`;
    while (values.includes(candidate)) candidate += "-";
    return candidate;
}

function escaped(markdown: string, start: number): boolean {
    let count = 0;
    while (markdown[start - count - 1] === "\\") count++;
    return count % 2 !== 0;
}

function markdownLabel(value: string): string {
    return value.replace(/[\\[\]]/g, "\\$&");
}

function decode(value: string): string {
    try { return decodeURIComponent(value); } catch { return value; }
}

const routes: ReadonlyArray<readonly [string, readonly PackEntity["kind"][]]> = [
    ["/items/magic/", ["magic-item"]], ["/items/", ["equipment"]], ["/weapons/", ["weapon"]], ["/armors/", ["armor"]],
    ["/spells/", ["spell"]], ["/screens/", ["condition", "rule", "rule-group"]], ["/bestiary/", ["monster"]],
    ["/character-sheets/", ["character-sheet"]], ["/backgrounds/", ["background"]], ["/feats/", ["feat"]],
    ["/classes/", ["class", "subclass"]], ["/races/", ["race", "subrace"]],
    ["/track/", ["track"]], ["/playlist/", ["playlist"]], ["/scene/", ["scene"]], ["/adventure/", ["adventure"]],
];

function legacyName(value: string): string {
    return decode(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function legacyRoute(url: string) {
    const path = url.replace(/^dnd:/, "").replace(/^https?:\/\/(?:www\.)?ttg\.club(?=\/)/i, "");
    for (const [prefix, kinds] of routes) {
        if (path.startsWith(prefix)) return { kinds, slug: legacyName(fileName(path.split(/[?#]/, 1)[0].replace(/\/$/, ""))) };
    }
}

function readableLabel(node: ReturnType<typeof markdownNodes>[number]): string {
    if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
    if (node.type === "text" || node.type === "inlineCode") return node.value;
    return "children" in node ? node.children.map(readableLabel).join("") : "";
}

const mediaBlockKinds = new Set(["track", "playlist", "scene", "adventure"]);
const referenceBlockKinds: Record<string, PackEntity["kind"][]> = {
    statblock: ["monster"], spell: ["spell"], screen: ["rule", "rule-group", "condition"], armor: ["armor"],
    weapon: ["weapon"], artifact: ["magic-item"], equip: ["equipment"], background: ["background"],
    feat: ["feat"], race: ["race", "subrace"], "dnd-class": ["class", "subclass"], charsheet: ["character-sheet"],
};

function readableDestination(value: string) {
    return decode(fileName(value.replace(/^dnd:/, "")));
}
