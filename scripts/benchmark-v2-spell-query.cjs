const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const init = require(process.cwd() + '/node_modules/sql.js');
const Module = require('node:module');
const path = require('node:path');
const { buildSync } = require('esbuild');
const bundle = buildSync({ entryPoints: ['src/data/content-pack/rows.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const compiled = new Module(path.resolve('src/data/content-pack/rows.ts'), module);
compiled.filename = path.resolve('src/data/content-pack/rows.ts');
compiled.paths = module.paths;
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
const { listCatalog } = compiled.exports;
(async () => {
  const SQL = await init();
  const db = new SQL.Database();
  db.run(fs.readFileSync('docs/v2/schemas/database-v2.sql', 'utf8'));
  db.run("INSERT INTO packs (pack_id,ruleset,draft_metadata_json) VALUES ('book','2024','{}')");
  db.run('BEGIN');
  const entity = db.prepare("INSERT INTO entities (pack_id,local_id,kind,revision,name_ru,name_en,search_name_ru,search_name_en) VALUES ('book',?,'spell','r',?,?,?,?)");
  const spell = db.prepare("INSERT INTO spells (pack_id,local_id,level,school,casting_time,range_text,duration,description,has_classes) VALUES ('book',?,?,?,'','','','',1)");
  const ref = db.prepare("INSERT INTO entity_refs (from_pack_id,from_local_id,role,field_path,to_pack_id,to_local_id) VALUES ('book',?,'spell.class','data.classes.0.entityId','classes',?)");
  for (let i = 0; i < 20000; i++) {
    const id = `spell${i}`, ru = `Заклинание ${i}`, en = `Spell ${i}`;
    entity.run([id, ru, en, ru.toLowerCase(), en.toLowerCase()]);
    spell.run([id, i % 10, i % 4 === 0 ? 'Эвокация' : 'Иллюзия']);
    ref.run([id, i % 3 === 0 ? 'wizard' : 'bard']);
  }
  entity.free(); spell.free(); ref.free(); db.run('COMMIT'); db.run('ANALYZE');
  let sql;
  const prepare = db.prepare.bind(db);
  db.prepare = (query, ...args) => { if (query.includes('FROM catalog_entities AS e')) sql = query; return prepare(query, ...args); };
  const filter = {kind:'spell', search:'spell', classIds:['classes:wizard'], levels:[0], schools:['Эвокация'], page:{offset:0,limit:51}};
  listCatalog(db, filter);
  const samples=[];
  for (let i=0;i<30;i++) { const start=performance.now(); listCatalog(db, filter); samples.push(performance.now()-start); }
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({node:process.version, sqlite:db.exec('select sqlite_version()')[0].values[0][0], rows:20000, samples:30, medianMs:samples[15], p95Ms:samples[28], returned:listCatalog(db, filter).length, plan:db.exec('EXPLAIN QUERY PLAN '+sql,['spell','spell','spell','classes','wizard',0,'Эвокация',51,0])[0].values.map(r=>r[3])},null,2));
  db.close();
})();
