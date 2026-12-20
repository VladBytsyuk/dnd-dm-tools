import { fireEvent, waitFor } from '@testing-library/dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ContentPackModal } from '../../../../src/ui/components/content-pack/ContentPackModal';

vi.mock('obsidian', () => ({
 Component: class { load() {} unload() {} }, MarkdownRenderer: { render: vi.fn(async (_app: unknown, markdown: string, target: HTMLElement) => {
  const match = markdown.match(/\]\((#dnd-pack-[^)]+)\)/); if (match) { const a = target.appendChild(document.createElement('a')); a.href = match[1]; a.textContent = 'Dependency'; }
 }) },
 Modal: class { contentEl = document.createElement('div'); app = {}; setTitle() {} },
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
