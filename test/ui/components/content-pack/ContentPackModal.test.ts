import { assembleEntities } from '../../../../src/domain/content-pack/assembly';
import { byteArraySource, openPack, writePack } from '../../../../src/domain/content-pack';
import { fireEvent, waitFor } from '@testing-library/dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { previewVaultTransfer } from '../../../../src/ui/components/content-pack/VaultCampaignTransfer';
import { EmptyFullCharacterSheet } from '../../../../src/domain/models/character/FullCharacterSheet';
import { ContentPackModal } from '../../../../src/ui/components/content-pack/ContentPackModal';

vi.mock('obsidian', async () => ({
 parseYaml: (await import('yaml')).parse,
 Component: class { load() {} unload() {} }, MarkdownRenderer: { render: vi.fn(async (_app: unknown, markdown: string, target: HTMLElement) => {
  const matches = [...markdown.matchAll(/(!?)\[([^\]]*)\]\((#dnd-pack-[^)]+)\)/g)];
  if (!matches.length) target.textContent = markdown;
  for (const [, embed, label, destination] of matches) {
   if (embed) { const img = target.appendChild(document.createElement('img')); img.src = destination; img.alt = label; }
   else { const a = target.appendChild(document.createElement('a')); a.href = destination; a.textContent = label; }
  }
 }) },
 Modal: class { contentEl = document.createElement('div'); constructor(public app: unknown) {} setTitle() {} },
 Setting: class {
  row: HTMLElement;
  constructor(host: HTMLElement) { this.row = host.appendChild(document.createElement('div')); }
  setName() { return this; }
  addButton(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('button')); const c = { setButtonText(s: string) { e.textContent=s; return c; }, setWarning() { return c; }, onClick(f: () => void) { e.addEventListener('click',f); return c; } }; fn(c); return this; }
  addText(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('input')); const c = { inputEl:e, setPlaceholder(s: string) { e.placeholder=s; return c; }, onChange(f: (s:string) => void) { e.addEventListener('change',()=>f(e.value)); return c; } }; fn(c); return this; }
  addDropdown(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('select')); const c = { selectEl:e, addOption(v:string,t:string) { e.add(new Option(t,v)); return c; }, addOptions(o:Record<string,string>) { for(const [v,t] of Object.entries(o)) e.add(new Option(t,v)); return c; }, setValue(v:string) { e.value=v; return c; }, onChange(f:(v:string)=>void) { e.addEventListener('change',()=>f(e.value)); return c; } }; fn(c); return this; }
 }
}));
beforeEach(() => Object.defineProperties(HTMLElement.prototype, {
 empty: { configurable:true, value() { this.replaceChildren(); } },
 createDiv: { configurable:true, value() { return this.appendChild(document.createElement('div')); } },
 createEl: { configurable:true, value(tag:string,o:any={}) { const e=document.createElement(tag); if(o.text) e.textContent=o.text; if(o.value!==undefined) e.value=o.value; if(o.type) e.type=o.type; for(const [k,v] of Object.entries(o.attr??{})) e.setAttribute(k,String(v)); return this.appendChild(e); } }
}));
afterEach(() => document.body.replaceChildren());

it('refreshes choices and suggestions and preserves an unsaved editor buffer', async () => {
 const old = { entityId:'old:note',kind:'note',name:{ru:'Old'},data:{markdown:'old'} };
 const current = { entityId:'new:note',kind:'note',name:{ru:'New'},data:{markdown:'new'} };
 let edition='2024', enabled=true, listener=()=>{};
 const service = { subscribe(f:()=>void) { listener=f; return ()=>{}; }, catalogRuleset:()=>edition,
  list:({search}:any={}) => (enabled ? [edition==='2024'? current:old] : []).filter(e=>!search || e.name.ru.toLowerCase().includes(search.toLowerCase())),
  resolve:(id:string)=>({status:'available',entity:id===old.entityId?old:current,revision:'r1'}),
  setCatalog:async(v:string)=>{edition=v;listener();} };
 const modal = new ContentPackModal({} as any,service as any,()=>{}); document.body.appendChild(modal.contentEl); modal.onOpen();
 const options=()=>Array.from(modal.contentEl.querySelectorAll('[role="option"]')).map(o=>o.textContent);
 fireEvent.focus(modal.contentEl.querySelector('input[placeholder="пакет:карточка"]')!);
 await waitFor(()=>expect(options()).toEqual(['New · new:note']));
 fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!,{target:{value:'new:note'}});
 const textarea=modal.contentEl.querySelector('textarea')!;
 fireEvent.input(textarea,{target:{value:'unsaved'}});
 enabled=false; listener(); await waitFor(()=>expect(options()).toEqual([]));
 expect(modal.contentEl.querySelector('textarea')?.value).toBe('unsaved');
 enabled=true; edition='2014'; listener(); await waitFor(()=>expect(options()).toEqual(['Old · old:note']));
 expect((modal.contentEl.querySelector('select') as HTMLSelectElement).value).toBe('2014');
 const search=Array.from(modal.contentEl.querySelectorAll('input')).find(e=>!e.placeholder && e.type==='text')!;
 fireEvent.change(search,{target:{value:'missing'}}); await waitFor(()=>expect(options()).toEqual([]));
 modal.onClose();
});

it('updates a visible reference when its dependency becomes available', async () => {
 const source = { entityId:'story:note',kind:'note',name:{ru:'Story'},data:{markdown:'[Dependency](dnd:base:note)'} };
 const target = { entityId:'base:note',kind:'note',name:{ru:'Base'},data:{markdown:''} };
 let available=false, listener=()=>{};
 const service = { subscribe(f:()=>void) { listener=f; return ()=>{}; }, catalogRuleset:()=> '2024', list:()=>[source],
  resolve:(id:string) => id===source.entityId ? {status:'available',entity:source,revision:'r'} : available ? {status:'available',entity:target,revision:'r'} : {status:'missing'},
  resolveLink:()=>available ? {status:'available',entity:target,revision:'r'} : {status:'missing'} };
 const modal = new ContentPackModal({} as any,service as any,()=>{}); document.body.appendChild(modal.contentEl); modal.onOpen();
 fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!,{target:{value:'story:note'}});
 await waitFor(()=>expect(modal.contentEl.textContent).toContain('ссылка недоступна'));
 available=true; listener();
 await waitFor(()=>expect(Array.from(modal.contentEl.querySelectorAll('a')).some(a=>a.textContent==='Dependency')).toBe(true));
 expect(modal.contentEl.textContent).not.toContain('ссылка недоступна');
 modal.onClose();
});

it('preserves a stale buffer until the user reloads and then writes against the current revision', async () => {
 let entity = { entityId:'story:note',kind:'note',name:{ru:'Story'},data:{markdown:'original'} };
 let revision='old', listener=()=>{};
 const service = { subscribe(f:()=>void) { listener=f; return ()=>{}; }, catalogRuleset:()=> '2024', list:()=>[entity],
  resolve:()=>({status:'available',entity,revision}),
  edit:vi.fn(async (_value: unknown, expected: string) => { if (expected !== revision) throw new Error('Карточка изменилась. Откройте её заново.'); }) };
 const modal = new ContentPackModal({} as any,service as any,()=>{}); document.body.appendChild(modal.contentEl); modal.onOpen();
 fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!,{target:{value:'story:note'}});
 const buffer = JSON.stringify({...entity,data:{markdown:'unsaved'}});
 fireEvent.input(modal.contentEl.querySelector('textarea')!,{target:{value:buffer}});
 entity = {...entity,data:{markdown:'updated'}}; revision='new'; listener();
 expect(modal.contentEl.querySelector('textarea')?.value).toBe(buffer);
 expect(modal.contentEl.textContent).toContain('Карточка изменилась. Буфер сохранён');
 fireEvent.click(Array.from(modal.contentEl.querySelectorAll('button')).find(button => button.textContent==='Записать локально')!);
 await waitFor(()=>expect(service.edit).toHaveBeenCalledWith(expect.objectContaining({data:{markdown:'unsaved'}}),'old'));
 await waitFor(()=>expect(modal.contentEl.textContent).toContain('Карточка изменилась. Откройте её заново.'));
 expect(modal.contentEl.querySelector('textarea')?.value).toBe(buffer);
 fireEvent.click(Array.from(modal.contentEl.querySelectorAll('button')).find(button => button.textContent==='Отбросить буфер и загрузить текущую версию')!);
 expect(JSON.parse(modal.contentEl.querySelector('textarea')!.value).data.markdown).toBe('updated');
 fireEvent.input(modal.contentEl.querySelector('textarea')!,{target:{value:JSON.stringify({...entity,data:{markdown:'resolved'}})}});
 fireEvent.click(Array.from(modal.contentEl.querySelectorAll('button')).find(button => button.textContent==='Записать локально')!);
 await waitFor(()=>expect(service.edit).toHaveBeenCalledWith(expect.objectContaining({data:{markdown:'resolved'}}),'new'));
 modal.onClose();
});

it('keeps an unavailable card buffer copyable until it is explicitly discarded', () => {
 const entity = { entityId:'story:note',kind:'note',name:{ru:'Story'},data:{markdown:'original'} };
 let available=true, listener=()=>{};
 const service = { subscribe(f:()=>void) { listener=f; return ()=>{}; }, catalogRuleset:()=> '2024',
  list:()=>available ? [entity] : [], resolve:()=>available ? {status:'available',entity,revision:'old'} : {status:'missing'} };
 const modal = new ContentPackModal({} as any,service as any,()=>{}); document.body.appendChild(modal.contentEl); modal.onOpen();
 fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!,{target:{value:'story:note'}});
 fireEvent.input(modal.contentEl.querySelector('textarea')!,{target:{value:'unsaved'}});
 available=false; listener();
 const buffer = modal.contentEl.querySelector<HTMLTextAreaElement>('textarea[aria-label="Незаписанный буфер"]')!;
 expect(buffer.value).toBe('unsaved'); expect(buffer.readOnly).toBe(true);
 fireEvent.click(Array.from(modal.contentEl.querySelectorAll('button')).find(button => button.textContent==='Отбросить буфер')!);
 expect(modal.contentEl.querySelector('textarea')).toBeNull();
 modal.onClose();
});

it("previews relative and Wiki links, copied assets and skips, with explicit confirmation and cancellation", async () => {
 const file = (path: string) => {
  const name = path.split("/").pop()!;
  const [basename, extension] = name.split(".");
  return { path, name, basename, extension };
 };
 const start = file("sessions/Start.md"), next = file("sessions/Next.md"), audio = file("audio/Theme.ogg");
 const all = [start, next, audio];
 const contents = new Map([
  [start, '[[Next#Opening|Next chapter]]\n\n![Theme](../audio/Theme.ogg)\n\n![[../audio/Theme.ogg]]\n\n[Missing](../missing.md)\n\n`[[Ignore]]`\n\n```md\n[[Ignore]]\n```'],
  [next, '# Opening\n\n[Start](./Start.md)'],
 ]);
 const app = {
  vault: { getMarkdownFiles: () => [start, next], getFileByPath: (path: string) => all.find(f => f.path === path) ?? null,
   read: async (target: ReturnType<typeof file>) => contents.get(target),
   readBinary: vi.fn(async () => Uint8Array.of(1, 2, 3).buffer) },
  metadataCache: { getFirstLinkpathDest: () => null },
 };
 const describeAssembly = vi.fn((manifest, _ids, entities) => ({manifest, entities}));
 const assemble = vi.fn(async () => ({ bytes: Uint8Array.of(1), diagnostics: [] }));
 const service = { subscribe: () => () => {}, catalogRuleset: () => "2024", list: () => [], packs: () => [], describeAssembly, assemble };
 const modal = new ContentPackModal(app as any, service as any, () => {});
 document.body.appendChild(modal.contentEl);
 modal.onOpen();
 const button = (text: string) => Array.from(modal.contentEl.querySelectorAll("button")).find(b => b.textContent === text)!;
 fireEvent.input(modal.contentEl.querySelector('input[aria-label="ID нового пакета"]')!, { target: { value: "trip" } });
 fireEvent.input(modal.contentEl.querySelector('input[aria-label="Название нового пакета"]')!, { target: { value: "Trip" } });
 fireEvent.click(button("Загрузить список"));
 const menu = modal.contentEl.querySelector<HTMLSelectElement>('select[aria-label="Заметка или локальная запись"]')!;
 await waitFor(() => expect(menu.options).toHaveLength(3));
 fireEvent.change(menu, { target: { value: "note:sessions/Start.md" } });
 fireEvent.change(menu, { target: { value: "note:sessions/Next.md" } });
 fireEvent.click(button("Предпросмотр сборки"));
 await waitFor(() => expect(modal.contentEl.textContent).toContain("Пропуски переноса"));
 expect(modal.contentEl.textContent).toContain("sessions/Start.md → ../missing.md");
 expect(modal.contentEl.textContent).not.toContain("→ Ignore");
 expect(app.vault.readBinary).toHaveBeenCalledTimes(1);
 const records = describeAssembly.mock.calls[0][2];
 const body = records.find((e: any) => e.name.ru === "Start").data.markdown;
 expect(body).toMatch(/\[Next chapter\]\(dnd:transfer-[^:]+:note-next.md#Opening\)/);
 expect(body).toMatch(/!\[Theme\]\(dnd:transfer-[^:]+:asset-theme.ogg\)/);
 expect(body).toContain('`[[Ignore]]`');
 expect(records.filter((e: any) => e.kind === "asset")).toHaveLength(1);
 expect(assemble).not.toHaveBeenCalled();
 fireEvent.click(button("Отменить"));
 expect(button("Создать и скачать .dndpack")).toBeUndefined();
 expect(assemble).not.toHaveBeenCalled();
 modal.onClose();
});

it("plays normal and combat audio using packaged Blob URLs and honors loop", async () => {
 const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
 URL.createObjectURL = vi.fn(() => "blob:campaign");
 URL.revokeObjectURL = vi.fn();
 try {
  const track = { entityId: "story:track", kind: "track", name: { ru: "Дождь" },
   data: { atmosphere: "Тревожная", loop: true, normalAudioId: "story:normal", combatAudioId: "story:combat" } };
  const assets = Object.fromEntries(["normal", "combat"].map(slot => [`story:${slot}`, {
   entityId: `story:${slot}`, kind: "asset", name: { en: slot }, data: { fileName: `${slot}.ogg`, mediaType: "audio/ogg", byteLength: 2 },
  }]));
  const service = { subscribe: () => () => {}, catalogRuleset: () => "2024", list: () => [track],
   resolve: () => ({ status: "available", entity: track, revision: "r1" }),
   resolveLink: (_source: string, id: string) => ({ status: "available", entity: assets[id] }),
   asset: vi.fn(async () => Uint8Array.of(1, 2)) };
  const modal = new ContentPackModal({} as any, service as any, () => {});
  document.body.appendChild(modal.contentEl);
  modal.onOpen();
  fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!, { target: { value: "story:track" } });
  await waitFor(() => expect(modal.contentEl.querySelectorAll("audio")).toHaveLength(2));
  expect(modal.contentEl.textContent).toContain("Тревожная");
  expect(service.asset.mock.calls).toEqual([["story:normal"], ["story:combat"]]);
  for (const player of modal.contentEl.querySelectorAll("audio")) {
   expect(player.src).toBe("blob:campaign");
   expect(player.loop).toBe(true);
  }
  modal.onClose();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:campaign");
 } finally {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
 }
});

it("takes an explicit local campaign, chooses its graph dependencies and captures the active tracker participant", async () => {
 const note = { path: "scenes/cave.md", name: "cave.md", basename: "cave", extension: "md" };
 const audio = { path: "assets/audio.wav", name: "audio.wav", basename: "audio", extension: "wav" };
 const app = {
  vault: { getFileByPath: (path: string) => [note, audio].find(file => file.path === path) ?? null,
   read: async () => "# Пещера", readBinary: async () => Uint8Array.of(1, 2).buffer },
 };
 const pc = EmptyFullCharacterSheet();
 pc.name.rus = "Герой";
 const participant = { id: 8, name: "Герой", side: "pc", initiative: 9, initiativeModifier: 0, armorClass: 14, passivePerception: 10,
  hpCurrent: 4, hpMax: 7, hpTemporary: 0, isDead: false, isConcentrating: false, conditions: [], url: "/character-sheets/local",
  owlbearItemId: "session-only" };
 const media = {
  audioFiles: [{ id: "audio", path: audio.path, alias: "Звук пещеры" }], musicVolume: 0.4,
  tracks: [{ id: "track", name: "Эхо", atmosphere: "Тишина", loop: true, normalAudioId: "audio", combatAudioId: "audio" }],
  playlists: [{ id: "playlist", name: "Плейлист", atmosphere: "", items: [{ id: "one", trackId: "track" }, { id: "two", trackId: "track" }] }],
  scenes: [{ id: "scene", name: "Пещера", campaignName: "Тур", notePath: note.path, trackId: "track" }],
  adventures: [{ id: "adventure", name: "Тур", campaignName: "Тур", notePath: note.path, playlistId: "playlist",
   scenes: [{ id: "scene", position: { x: 0, y: 1 } }], links: [] }],
 };
 const plugin = {
  getMediaState: () => media,
  getEncounterManager: () => ({ current: { encounter: { name: "Бой", participants: [participant] }, activeParticipantIndex: 0, round: 3 } }),
  characterSheetFeature: { repository: { getFullItemByUrl: async () => pc } },
 };
 const service = { resolve: () => ({ status: "missing" }) };
 const preview = await previewVaultTransfer(app as any, service as any,
  ["adventure:adventure", "encounter:current", "sheet:/character-sheets/local"], plugin as any);
 const asset = preview.entities.find(entity => entity.kind === "asset");
 const battle = preview.entities.find(entity => entity.kind === "encounter");
 const sheet = preview.entities.find(entity => entity.kind === "character-sheet");
 expect(asset?.name.ru).toBe("Звук пещеры");
 expect(preview.bytes.size).toBe(1);
 expect(preview.skipped).toEqual([]);
 expect(battle?.data).toMatchObject({ round: 3, activeParticipantId: "8", participants: [{ characterSheetId: sheet?.entityId }] });
 expect(JSON.stringify(preview.entities)).not.toContain("session-only");
 expect(preview.entities.map(entity => entity.kind).sort()).toEqual(["adventure", "asset", "character-sheet", "encounter", "note", "playlist", "scene", "track"]);
});

it("maps legacy references, keeps missing full IDs, and diagnoses legacy targets without a match", async () => {
 const source = { path: "scenes/source.md", extension: "md", name: "source.md", basename: "source" };
 const other = { path: "scenes/other.md", extension: "md", name: "other.md", basename: "other" };
 const body = "[Огненный шар](dnd:/spells/fireball) [Книга](dnd:missing:shield) [[other]] [Пропуск](dnd:/spells/unknown)";
 const app = {
  vault: { getFileByPath: (path: string) => [source, other].find(file => file.path === path) ?? null,
   read: async (file: typeof source) => file === source ? body : "# Selected note" },
  metadataCache: { getFirstLinkpathDest: () => null },
 };
 const pc = EmptyFullCharacterSheet();
 pc.name.rus = "Герой";
 pc.data.spells.levels[0].spells = [
  { id: "s1", name: "Fireball", level: 0, preparationState: "prepared", linkedSpellUrl: "/spells/fireball" },
  { id: "s2", name: "Shield", level: 0, preparationState: "prepared", linkedSpellUrl: "missing:shield" },
  { id: "s3", name: "Unknown", level: 0, preparationState: "none", linkedSpellUrl: "/spells/obsolete" },
 ];
 pc.data.equipmentList = [
  { id: "e1", name: { value: "Плащ" }, onCharacter: true, isMagic: true, isAttuned: false, notesVisibility: false, notes: { value: "" }, linkedUrl: "/items/magic/cloak" },
  { id: "e2", name: { value: "Инструмент" }, onCharacter: true, isMagic: false, isAttuned: false, notesVisibility: false, notes: { value: "" }, linkedUrl: "missing:tool" },
  { id: "e3", name: { value: "Осколок" }, onCharacter: false, isMagic: false, isAttuned: false, notesVisibility: false, notes: { value: "" }, linkedUrl: "/items/obsolete" },
 ];
 const participant = { id: 8, name: "Гоблин", side: "enemy", initiative: 9, initiativeModifier: 0, armorClass: 14, passivePerception: 10,
  hpCurrent: 4, hpMax: 7, hpTemporary: 0, isDead: false, url: "/bestiary/goblin",
  conditions: [{ url: "/screens/unconscious", expiresOnRound: null }, { url: "/screens/obsolete", expiresOnRound: 3 }],
 };
 const entries = [
  { entityId: "book:fireball", kind: "spell", name: { en: "Fireball" } },
  { entityId: "book:goblin", kind: "monster", name: { en: "Goblin" } },
  { entityId: "book:cloak", kind: "magic-item", name: { en: "Cloak" } },
 ];
 const plugin = {
  getMediaState: () => ({ tracks: [], playlists: [], scenes: [], adventures: [], audioFiles: [] }),
  getEncounterManager: () => ({ current: { encounter: { name: "Бой", participants: [participant] }, activeParticipantIndex: 0, round: 3 } }),
  characterSheetFeature: { repository: { getFullItemByUrl: async () => pc } },
 };
 const service = { list: () => entries, entityKind: (id: string) => entries.find(entry => entry.entityId === id)?.kind };
 const preview = await previewVaultTransfer(app as any, service as any,
  ["note:scenes/source.md", "note:scenes/other.md", "encounter:current", "sheet:/character-sheets/local"], plugin as any);
 const note = preview.entities.find(entity => entity.kind === "note" && entity.name.ru === "source");
 expect(note?.data.markdown).toContain("[Огненный шар](dnd:book:fireball) [Книга](dnd:missing:shield)");
 expect(note?.data.markdown).toMatch(/\[other\]\(dnd:transfer-[^:]+:note-other.md\) Пропуск$/);
 expect(note?.data.markdown).not.toContain("dnd:/");
 const asleep = preview.entities.find(entity => entity.kind === "condition");
 expect(asleep).toMatchObject({ name: { ru: "Бессознательный" }, data: { description: expect.stringMatching(/без сознания/) } });
 expect(preview.entities.find(entity => entity.kind === "encounter")?.data).toMatchObject({
  participants: [{ monsterId: "book:goblin", conditions: [{ conditionId: asleep?.entityId, expiresOnRound: null }] }],
 });
 const sheet = preview.entities.find(entity => entity.kind === "character-sheet");
 expect(sheet?.data.character?.spells.levels[0].spells.map(spell => spell.spellId)).toEqual(["book:fireball", "missing:shield", undefined]);
 expect(sheet?.data.character?.equipmentList?.map(item => item.equipmentId)).toEqual(["book:cloak", "missing:tool", undefined]);
 expect(preview.skipped).toEqual(expect.arrayContaining([
  "scenes/source.md → dnd:/spells/unknown", "Бой · Гоблин → /screens/obsolete",
  "Герой · Unknown → /spells/obsolete", "Герой · Осколок → /items/obsolete",
 ]));
});

it("packs HTML images and media snapshots as records with bytes and reports unsupported markup", async () => {
 const files = [
  { path: "scene.md", extension: "md", name: "scene.md", basename: "scene" },
  { path: "maps/gate.png", extension: "png", name: "gate.png", basename: "gate" },
  { path: "audio/theme.wav", extension: "wav", name: "theme.wav", basename: "theme" },
 ];
 const snapshot = {
  schemaVersion: 2, kind: "track", track: { id: "theme", url: "/track/theme", name: "Theme", atmosphere: "", loop: false,
   normalAudioId: "normal", combatAudioId: "normal" },
  audioFiles: [{ id: "normal", alias: "Theme audio", path: "audio/theme.wav" }],
 };
 const markdown = [
  '<div><img src="maps/gate.png" alt="Ворота"></div>',
  '<video src="lost.mp4"></video>',
  '```track', JSON.stringify(snapshot), '```',
  '```track', 'invalid', '```',
 ].join("\n\n");
 const app = { vault: { getFileByPath: (path: string) => files.find(file => file.path === path) ?? null,
  read: async () => markdown, readBinary: async (file: typeof files[number]) => Uint8Array.of(file.extension === "png" ? 1 : 2).buffer },
 };
 const preview = await previewVaultTransfer(app as any, {} as any, ["note:scene.md"]);
 const note = preview.entities.find(entity => entity.kind === "note");
 const track = preview.entities.find(entity => entity.kind === "track");
 const image = preview.entities.find(entity => entity.kind === "asset" && entity.data.mediaType === "image/png");
 const audio = preview.entities.find(entity => entity.kind === "asset" && entity.data.mediaType === "audio/wav");
 expect(note?.data.markdown).toContain(`![Ворота](dnd:${image?.entityId})`);
 expect(note?.data.markdown).toContain(`[Theme](dnd:${track?.entityId})`);
 expect(track?.data).toEqual({ atmosphere: "", loop: false, normalAudioId: audio?.entityId, combatAudioId: audio?.entityId });
 expect([...preview.bytes.values()]).toEqual([Uint8Array.of(1), Uint8Array.of(2)]);
 expect(preview.skipped).toEqual(expect.arrayContaining(["scene.md → HTML video src: lost.mp4", expect.stringContaining("scene.md → блок track")]));
 const pack = assembleEntities({
  packId: "trip", format: "dnd-dm-tools-pack", formatVersion: 1, title: "Trip", version: 1, ruleset: "2024", dependencies: [],
 }, preview.entities);
 const chunks: Uint8Array[] = [];
 await writePack({ manifest: pack.manifest, entities: pack.entities, assets: new Map([...preview.bytes].map(([oldId, bytes]) =>
  [pack.idMap.get(oldId)!.split(":")[1], byteArraySource(bytes)])) }, { async write(bytes) { chunks.push(bytes); } });
 files.length = 0;
 const reader = await openPack(byteArraySource(Uint8Array.from(chunks.flatMap(bytes => [...bytes]))));
 expect((await reader.readEntities()).entities.find(entity => entity.kind === "track")?.data).toMatchObject({
  normalAudioId: pack.idMap.get(audio!.entityId), combatAudioId: pack.idMap.get(audio!.entityId),
 });
 await expect(reader.verifyAssets()).resolves.toBeUndefined();
});

it("embeds only the named section or block and reports missing fragments", async () => {
 const source = { entityId: "story:main", kind: "note", name: { ru: "Main" }, data: { markdown: [
  "![часть](dnd:story:shared#%D0%92%D0%BE%D1%80%D0%BE%D1%82%D0%B0)",
  "![блок](dnd:story:shared#%5Esecret)",
  "![нет](dnd:story:shared#Missing)",
 ].join("\n\n") } };
 const target = { entityId: "story:shared", kind: "note", name: { ru: "Shared" }, data: {
  markdown: "## Ворота\n\nСтражник\n\n## Башня\n\nЧужой раздел\n\nТайник ^secret",
 } };
 const available = (entity: unknown) => ({ status: "available", entity, revision: "r1" });
 const service = { subscribe: () => () => {}, catalogRuleset: () => "2024", list: () => [source],
  resolve: () => available(source), resolveLink: () => available(target) };
 const modal = new ContentPackModal({} as any, service as any, () => {});
 document.body.appendChild(modal.contentEl);
 modal.onOpen();
 fireEvent.change(modal.contentEl.querySelector('select[aria-label="Карточка"]')!, { target: { value: source.entityId } });
 await waitFor(() => expect(modal.contentEl.textContent).toContain("Фрагмент заметки не найден: Missing"));
 expect(modal.contentEl.textContent).toContain("Стражник");
 expect(modal.contentEl.textContent).toContain("Тайник");
 expect(modal.contentEl.textContent).not.toContain("Чужой раздел");
 modal.onClose();
});

it("removes a broken link around an image without damaging the packaged image and ignores HTML comments", async () => {
 const file = (name: string) => ({ path: name, name, basename: name.split(".")[0], extension: name.split(".")[1] });
 const files = ["note.md", "m.png", "hidden.png", "visible.png"].map(file);
 const body = 'Перед [![Карта](m.png)](dnd:/spells/unknown) после\n\n' +
  '<!-- <img src="hidden.png"> -->\n<img src="visible.png" alt="Вход">';
 const readBinary = vi.fn(async (source: ReturnType<typeof file>) => Uint8Array.of(source.name === "m.png" ? 9 : 8, 0).buffer);
 const app = { vault: { getFileByPath: (path: string) => files.find(item => item.path === path) ?? null,
  read: async () => body, readBinary }, metadataCache: { getFirstLinkpathDest: () => null } };
 const preview = await previewVaultTransfer(app as any, { list: () => [] } as any, ["note:note.md"]);
 const records = preview.entities.filter(entity => entity.kind === "asset");
 const map = records.find(entity => entity.name.ru === "m.png")!;
 const visible = records.find(entity => entity.name.ru === "visible.png")!;
 const note = preview.entities.find(entity => entity.kind === "note");
 expect(note?.data.markdown).toBe(`Перед ![Карта](dnd:${map.entityId}) после\n\n<!-- <img src="hidden.png"> -->\n\n\n![Вход](dnd:${visible.entityId})\n\n`);
 expect(readBinary.mock.calls.map(([source]) => source.name)).toEqual(["m.png", "visible.png"]);
 expect(preview.bytes.get(map.entityId)).toEqual(Uint8Array.of(9, 0));
 expect(preview.bytes.get(visible.entityId)).toEqual(Uint8Array.of(8, 0));
 expect(preview.skipped).toEqual(["note.md → dnd:/spells/unknown"]);
});
