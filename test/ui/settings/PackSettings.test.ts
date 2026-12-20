import { fireEvent, screen, waitFor } from '@testing-library/dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { PackSettings } from '../../../src/ui/settings/PackSettings';
import { PackDeletionConflict } from '../../../src/data/content-pack/service';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { ContentPackService } from '../../../src/data/content-pack/service';
import { V2Database } from '../../../src/data/content-pack/database';
import { writePack } from '../../../src/domain/content-pack';
import type { PackEntity, PackManifest } from '../../../src/domain/content-pack';
import type { PackStorage } from '../../../src/data/content-pack/storage';

vi.mock('obsidian', () => ({ Setting: class {
  row: HTMLElement; name: HTMLElement; desc: HTMLElement;
  constructor(host: HTMLElement) { this.row = host.appendChild(document.createElement('div')); this.name = this.row.appendChild(document.createElement('span')); this.desc = this.row.appendChild(document.createElement('p')); }
  setName(s: string) { this.name.textContent = s; return this; } setDesc(s: string) { this.desc.textContent = s; return this; }
  addButton(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('button')); const c = { setButtonText(s: string) { e.textContent = s; return c; }, setDisabled(v: boolean) { e.disabled = v; return c; }, onClick(f: () => void) { e.addEventListener('click', f); return c; } }; fn(c); return this; }
  addToggle(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('input')); e.type = 'checkbox'; const c = { setValue(v: boolean) { e.checked = v; return c; }, setDisabled(v: boolean) { e.disabled = v; return c; }, onChange(f: (v: boolean) => void) { e.addEventListener('change', () => f(e.checked)); return c; } }; fn(c); return this; }
  addText(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('input')); const c = { setValue(v: string) { e.value = v; return c; }, setPlaceholder(v: string) { e.placeholder = v; return c; }, setDisabled(v: boolean) { e.disabled = v; return c; }, onChange(f: (v: string) => void) { e.addEventListener('change', () => f(e.value)); return c; } }; fn(c); return this; }
  addDropdown(fn: (c: any) => void) { const e = this.row.appendChild(document.createElement('select')); const c = { addOptions(o: Record<string,string>) { for (const [v,t] of Object.entries(o)) e.add(new Option(t,v)); return c; }, setValue(v: string) { e.value = v; return c; }, setDisabled(v: boolean) { e.disabled = v; return c; }, onChange(f: (v: string) => void) { e.addEventListener('change', () => f(e.value)); return c; } }; fn(c); return this; }
} }));

beforeEach(() => { Object.defineProperties(HTMLElement.prototype, {
  empty: { configurable: true, value() { this.replaceChildren(); } },
  createDiv: { configurable: true, value() { return this.appendChild(document.createElement('div')); } },
  createEl: { configurable: true, value(tag: string, o: any = {}) { const e = document.createElement(tag); if (o.text) e.textContent = o.text; if (o.type) e.type = o.type; for (const [k,v] of Object.entries(o.attr ?? {})) e.setAttribute(k, String(v)); return this.appendChild(e); } },
}); });
afterEach(() => { document.body.replaceChildren(); });

it('creates an unpublished pack in the chosen edition', async () => {
 const service = { subscribe: () => () => {}, packs: () => [], catalogRuleset: () => '2024',
  createPack: vi.fn().mockResolvedValue(undefined) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.click(screen.getByText('Создать пакет'));
 fireEvent.change(screen.getByPlaceholderText('my-pack'), {target:{value:'homebrew'}});
 fireEvent.change(screen.getByText('Название').parentElement!.querySelector('input')!, {target:{value:'Мой пакет'}});
 fireEvent.change(screen.getByText('Редакция').parentElement!.querySelector('select')!, {target:{value:'2014'}});
 fireEvent.click(screen.getByText('Создать'));
 await waitFor(() => expect(service.createPack).toHaveBeenCalledWith(expect.objectContaining({packId:'homebrew',title:'Мой пакет',ruleset:'2014',version:1})));
 ui.dispose();
});

it('switches editions and presents the locations blocking publication with undo', async () => {
 const manifest = { packId:'story', title:'Story', ruleset:'2024', version:1, dependencies:[] };
 const service = { subscribe: () => () => {}, packs: () => [{manifest, enabled:true, changes:1, published:true}], catalogRuleset: () => '2024', setCatalog: vi.fn().mockResolvedValue(undefined), unpublishedTargets: () => [], isCurrentSnapshot: () => false, dependents: () => [], resolve: () => ({status:'deleted'}), undoDelete: vi.fn().mockResolvedValue(undefined), save: vi.fn().mockRejectedValue(new PackDeletionConflict([{sourceId:'other:note',sourceName:'Note',targetId:'story:item',field:'data.markdown@1:1'}])) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '2014' } });
 await waitFor(() => expect(service.setCatalog).toHaveBeenCalledWith('2014'));
 await waitFor(() => expect(screen.getByText('Операция завершена.')).toBeTruthy());
 fireEvent.click(screen.getByText('Сохранить локальные изменения в пакет'));
 await waitFor(() => expect(screen.getAllByText(/Note \(other:note\)/)).toBeTruthy());
 fireEvent.click(screen.getByText('Отменить удаление'));
 await waitFor(() => expect(service.undoDelete).toHaveBeenCalledWith('story:item'));
 ui.dispose();
});

it('previews dependencies, updates their status and imports a package with missing dependencies', async () => {
 const incoming = { packId:'incoming', title:'Incoming', ruleset:'2024', version:2, dependencies:[{packId:'base'},{packId:'absent'}] };
 const base = { packId:'base', title:'Base', ruleset:'2024', version:1, dependencies:[] };
 let enabled = false; let notify = () => {};
 const service = { subscribe: (f: () => void) => { notify = f; return () => {}; }, packs: () => [{manifest:base, enabled, changes:0, published:true}], catalogRuleset: () => '2024', setPackEnabled: vi.fn(async (_p, value) => { enabled = value; notify(); }), unpublishedTargets: () => [], isCurrentSnapshot: () => false, dependents: () => [], inspectPack: vi.fn().mockResolvedValue(incoming), importPack: vi.fn().mockResolvedValue(undefined) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 const input = host.querySelector('input[type=file]')!;
 fireEvent.change(input, { target:{files:[{arrayBuffer:async () => Uint8Array.of(1,2).buffer}]} });
 await screen.findByText('Проверен: Incoming · 2024 · версия 2');
 expect(screen.getByText('base (base): отключён')).toBeTruthy();
 expect(screen.getByText('absent (absent): не установлен')).toBeTruthy();
 fireEvent.click(screen.getByRole('checkbox'));
 await screen.findByText('base (base): активен');
 await waitFor(() => expect((screen.getByText('Установить') as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByText('Установить'));
 await waitFor(() => expect(service.importPack).toHaveBeenCalledWith(Uint8Array.of(1,2)));
 ui.dispose();
});

it('requires a decision on local changes before deleting a package and shows dependents', async () => {
 const manifest = {packId:'base',title:'Base',ruleset:'2024',version:1,dependencies:[]};
 const dependent = {packId:'story',title:'Story',ruleset:'2024',version:1,dependencies:[{packId:'base'}]};
 const service = { subscribe: () => () => {}, packs: () => [{manifest,enabled:true,changes:1,published:true},{manifest:dependent,enabled:true,changes:0,published:true}], catalogRuleset: () => '2024', unpublishedTargets: () => [], isCurrentSnapshot: () => false, dependents: () => ['story'], discardChanges: vi.fn().mockResolvedValue(undefined), deletePack: vi.fn().mockResolvedValue(undefined) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.click(screen.getAllByText('Удалить')[0]);
 expect(screen.getByText(/Зависят: Story/)).toBeTruthy();
 expect(service.deletePack).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('Отбросить и продолжить'));
 await waitFor(() => expect(service.deletePack).toHaveBeenCalledWith('base'));
 await waitFor(() => expect(screen.getByText(/Очистка управляемых файлов выполнится при следующем запуске/)).toBeTruthy());
 expect(service.discardChanges).toHaveBeenCalledWith('base'); ui.dispose();
});

it('keeps the saved package available for export before confirming deletion', async () => {
 const manifest = {packId:'story',title:'Story',ruleset:'2024',version:1,dependencies:[]};
 let changes = 1, listener = () => {};
 const service = { subscribe: (fn: () => void) => { listener = fn; return () => {}; },
  packs: () => [{manifest,enabled:true,changes,published:true}], catalogRuleset: () => '2024',
  dependents: () => [], unpublishedTargets: () => [], save: vi.fn(async () => { changes = 0; listener(); }), deletePack: vi.fn() };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.click(screen.getByText('Удалить'));
 fireEvent.click(screen.getByText('Сохранить изменения'));
 await waitFor(() => expect(screen.getByText('Подтвердить')).toBeTruthy());
 expect(screen.getByText('Экспортировать')).toBeTruthy();
 expect(service.deletePack).not.toHaveBeenCalled();
 ui.dispose();
});

it('asks before replacing an installed version with local changes', async () => {
 const manifest = {packId:'story',title:'Story',ruleset:'2024',version:1,dependencies:[]};
 const incoming = {...manifest, version:2};
 const service = { subscribe: () => () => {}, packs: () => [{manifest,enabled:true,changes:1,published:true}], catalogRuleset: () => '2024', unpublishedTargets: () => [], isCurrentSnapshot: () => false, dependents: () => [], inspectPack: vi.fn().mockResolvedValue(incoming), discardChanges: vi.fn().mockResolvedValue(undefined), importPack: vi.fn().mockResolvedValue(undefined) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.change(host.querySelector('input[type=file]')!, {target:{files:[{arrayBuffer:async () => Uint8Array.of(3).buffer}]}});
 await screen.findByText('Проверен: Story · 2024 · версия 2');
 fireEvent.click(screen.getByText('Установить'));
 expect(screen.getByText('Заменить версию пакета?')).toBeTruthy();
 expect(service.importPack).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('Отбросить и продолжить'));
 await waitFor(() => expect(service.importPack).toHaveBeenCalledWith(Uint8Array.of(3), {replace:true}));
 expect(service.discardChanges).toHaveBeenCalledWith('story'); ui.dispose();
});

it('warns that export excludes local changes and exports the saved snapshot', async () => {
 const manifest = {packId:'story',title:'Story',ruleset:'2024',version:1,dependencies:[]};
 const service = { subscribe: () => () => {}, packs: () => [{manifest,enabled:true,changes:1,published:true}], catalogRuleset: () => '2024', unpublishedTargets: () => [], isCurrentSnapshot: () => false, dependents: () => [], exportPack: vi.fn().mockResolvedValue(Uint8Array.of(4)), unpublishedTargetsInSnapshot: vi.fn().mockResolvedValue([{sourceId:'story:scene',targetId:'library:spark',field:'data.noteId'}]) };
 const create = vi.fn().mockReturnValue('blob:test'); const revoke = vi.fn();
 vi.stubGlobal('URL', { createObjectURL:create, revokeObjectURL:revoke });
 const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 expect(screen.getByText(/Экспорт содержит последнюю сохранённую версию, без локальных правок/)).toBeTruthy();
 fireEvent.click(screen.getByText('Экспортировать'));
 await waitFor(() => expect(service.exportPack).toHaveBeenCalledWith('story'));
 await waitFor(() => expect(click).toHaveBeenCalled());
 await waitFor(() => expect(screen.getByText(/Для переноса целей ссылок сначала сохраните пакеты: library/)).toBeTruthy());
 expect(service.unpublishedTargetsInSnapshot).toHaveBeenCalledWith('story', Uint8Array.of(4));
 ui.dispose(); click.mockRestore(); vi.unstubAllGlobals();
});

it.each([true, false])('handles identical and older imports before asking to discard changes (identical: %s)', async identical => {
 const manifest = {packId:'story',title:'Story',ruleset:'2024',version:2,dependencies:[]};
 const incoming = {...manifest, version:identical ? 2 : 1};
 const service = { subscribe: () => () => {}, packs: () => [{manifest,enabled:true,changes:1,published:true}], catalogRuleset: () => '2024', dependents: () => [], unpublishedTargets: () => [], isCurrentSnapshot: vi.fn().mockReturnValue(identical), inspectPack: vi.fn().mockResolvedValue(incoming), discardChanges: vi.fn(), importPack: vi.fn().mockResolvedValue(undefined) };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 fireEvent.change(host.querySelector('input[type=file]')!, {target:{files:[{arrayBuffer:async () => Uint8Array.of(3).buffer}]}});
 await screen.findByText(`Проверен: Story · 2024 · версия ${incoming.version}`);
 fireEvent.click(screen.getByText('Установить'));
 if (identical) await waitFor(() => expect(service.importPack).toHaveBeenCalledWith(Uint8Array.of(3)));
 else expect(screen.getByText(/Для замены требуется пакет более новой версии/)).toBeTruthy();
 expect(service.discardChanges).not.toHaveBeenCalled();
 expect(screen.queryByText('Отбросить и продолжить')).toBeNull();
 ui.dispose();
});

it('identifies the package that must be saved to transfer a link to an unpublished entity', () => {
 const manifest = {packId:'story',title:'Story',ruleset:'2024',version:1,dependencies:[]};
 const service = { subscribe: () => () => {}, packs: () => [{manifest,enabled:true,changes:1,published:true}], catalogRuleset: () => '2024', dependents: () => [], unpublishedTargets: () => [{sourceId:'story:scene',targetId:'library:spark',field:'data.description@1:1'}] };
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service as any);
 expect(screen.getByText('Для переноса ссылки story:scene · data.description@1:1 → library:spark сначала сохраните пакет library.')).toBeTruthy();
 ui.dispose();
});

it('manages real mixed-edition packs, dependencies and a deletion conflict through settings', async () => {
 class MemoryStorage implements PackStorage {
  files = new Map<string, Uint8Array>();
  async read(path: string) { return this.files.get(path)?.slice(); }
  async write(path: string, bytes: Uint8Array) { this.files.set(path, bytes.slice()); }
  async remove(path: string) { this.files.delete(path); }
  async list(path: string) {
   const prefix = path ? `${path}/` : '';
   return [...this.files.keys()].filter(file => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'));
  }
 }
 const makeManifest = (packId: string, ruleset: '2014' | '2024', dependencies: string[] = []): PackManifest => ({
  format:'dnd-dm-tools-pack', formatVersion:1, packId, title:packId, ruleset, version:1,
  dependencies:dependencies.map(id => ({packId:id})),
 });
 const note = (id: string, markdown: string): PackEntity => ({ entityId:id, kind:'note', name:{ru:id}, data:{markdown} });
 const encode = async (manifest: PackManifest, entities: PackEntity[]) => {
  const chunks: Uint8Array[] = [];
  await writePack({manifest,entities}, {async write(bytes) { chunks.push(bytes); }});
  return Uint8Array.from(Buffer.concat(chunks));
 };
 const schema = readFileSync('docs/v2/schemas/database-v2.sql', 'utf8');
 const SQL = await initSqlJs(); const storage = new MemoryStorage();
 const db = await V2Database.open(SQL, storage, schema); const service = new ContentPackService(db, storage);
 const host = document.body.appendChild(document.createElement('div')); const ui = new PackSettings(host, service);
 const importFromUi = async (bytes: Uint8Array, title: string, ruleset: string) => {
  fireEvent.change(host.querySelector('input[type=file]')!, { target:{ files:[{arrayBuffer:async () => Uint8Array.from(bytes).buffer}] } });
  await screen.findByText(`Проверен: ${title} · ${ruleset} · версия 1`);
  fireEvent.click(screen.getByText('Установить'));
  await waitFor(() => expect(screen.queryByText(`Проверен: ${title} · ${ruleset} · версия 1`)).toBeNull());
 };
 const current = await encode(makeManifest('current','2024'), [note('current:note','2024')]);
 const library = await encode(makeManifest('library','2014'), [note('library:note','2014')]);
 const story = await encode(makeManifest('story','2014',['library']), [note('story:note','[link](dnd:library:note)')]);
 await importFromUi(current, 'current', '2024');
 await importFromUi(story, 'story', '2014');
 expect(service.resolveLink('story:note','library:note').status).toBe('missing');
 expect(screen.getByText('Зависимость library (library): не установлен')).toBeTruthy();
 await importFromUi(library, 'library', '2014');
 expect(service.resolveLink('story:note','library:note').status).toBe('available');
 expect(screen.getByText('Зависимость library (library): активен')).toBeTruthy();
 const row = () => screen.getByText('library · 2014 · версия 1').parentElement!;
 fireEvent.click(row().querySelector('input[type=checkbox]')!);
 await waitFor(() => expect(service.resolveLink('story:note','library:note').status).toBe('disabled'));
 expect(screen.getByText('Зависимость library (library): отключён')).toBeTruthy();
 await waitFor(() => expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).disabled).toBe(false));
 fireEvent.change(screen.getAllByRole('combobox')[0], {target:{value:'2014'}});
 await waitFor(() => expect(service.catalogRuleset()).toBe('2014'));
 expect(service.list().map(item => item.entityId)).toEqual(['story:note']);
 await waitFor(() => expect((row().querySelector('input[type=checkbox]') as HTMLInputElement).disabled).toBe(false));
 fireEvent.click(row().querySelector('input[type=checkbox]')!);
 await waitFor(() => expect(service.resolveLink('story:note','library:note').status).toBe('available'));
 await service.setCatalog('2024'); await service.setPackEnabled('current', false);
 await service.setCatalog('2014');
 expect(service.packs().find(pack => pack.manifest.packId === 'current')?.enabled).toBe(false);
 await service.edit(note('story:note',''));
 await service.remove('library:note');
 await service.edit(note('story:note','[link](dnd:library:note)'));
 const before = await service.exportPack('library');
 fireEvent.click(row().querySelector('button')!);
 await screen.findByText('Удаление заблокировано входящими ссылками.');
 expect(screen.getByText(/story:note.*data.markdown@1:1.*library:note/)).toBeTruthy();
 expect(await service.exportPack('library')).toEqual(before);
 fireEvent.click(screen.getByText('Отменить удаление'));
 await waitFor(() => expect(service.resolveLink('story:note','library:note').status).toBe('available'));
 await service.edit(note('library:note','edited'));
 expect(await service.exportPack('library')).toEqual(before);
 fireEvent.click(row().querySelector('button')!);
 await waitFor(() => expect(service.packs().find(pack => pack.manifest.packId === 'library')?.manifest.version).toBe(2));
 expect(await service.exportPack('library')).not.toEqual(before);
 ui.dispose(); await db.close();
 const reopenedDb = await V2Database.open(SQL, storage, schema); const reopened = new ContentPackService(reopenedDb, storage);
 expect(reopened.catalogRuleset()).toBe('2014');
 expect(reopened.packs().find(pack => pack.manifest.packId === 'current')?.enabled).toBe(false);
 expect(reopened.packs().find(pack => pack.manifest.packId === 'library')?.enabled).toBe(true);
 await reopenedDb.close();
});
