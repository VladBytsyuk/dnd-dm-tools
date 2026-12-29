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
  const entity = db.prepare("INSERT INTO entities (pack_id,local_id,kind,revision,name_ru,name_en,search_name_ru,search_name_en) VALUES ('book',?,'monster','r',?,?,?,?)");
  const spell = db.prepare("INSERT INTO monsters (pack_id,local_id,creature_type,challenge_rating,challenge_text) VALUES ('book',?,?,?,?)");
  const ref = db.prepare("INSERT INTO monster_ordered_values (pack_id,local_id,category,position,name) VALUES ('book',?,'damageImmunities',0,?)");
  for (let i = 0; i < 20000; i++) {
    const id = `spell${i}`, ru = `Заклинание ${i}`, en = `Spell ${i}`;
    entity.run([id, ru, en, ru.toLowerCase(), en.toLowerCase()]);
    spell.run([id, i % 2 === 0 ? 'undead' : 'beast', i % 10, String(i % 10)]);
    ref.run([id, i % 3 === 0 ? 'fire' : 'cold']);
  }
  entity.free(); spell.free(); ref.free(); db.run('COMMIT'); db.run('ANALYZE');
  let sql;
  const prepare = db.prepare.bind(db);
  db.prepare = (query, ...args) => { if (query.includes('FROM catalog_entities AS e')) sql = query; return prepare(query, ...args); };
  const filter = {kind:'monster', minChallenge:2, maxChallenge:6, damageImmunities:['fire'], monsterTypes:['undead'], page:{offset:0,limit:51}};
  listCatalog(db, filter);
  const samples=[];
  for (let i=0;i<30;i++) { const start=performance.now(); listCatalog(db, filter); samples.push(performance.now()-start); }
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({node:process.version, sqlite:db.exec('select sqlite_version()')[0].values[0][0], rows:20000, samples:30, medianMs:samples[15], p95Ms:samples[28], returned:listCatalog(db, filter).length, plan:db.exec('EXPLAIN QUERY PLAN '+sql,['monster',2,6,'fire','undead',51,0])[0].values.map(r=>r[3])},null,2));
  db.close();
})();
