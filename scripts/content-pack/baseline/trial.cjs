const fs=require('node:fs'), z=require('node:zlib'), s=require('libsodium-wrappers');
const {Encoder,Decoder}=require('cbor-x'), mp=require('@msgpack/msgpack');
const {performance}=require('node:perf_hooks'), assert=require('node:assert/strict');
const [corpus,ser,comp]=process.argv.slice(2);
const cbor=new Encoder({useRecords:false,mapsAsObjects:true}), cborDecoder=new Decoder({mapsAsObjects:true});
const json={encode:x=>Buffer.from(JSON.stringify(x)),decode:b=>JSON.parse(b.toString())};
const formats={json,cbor:{encode:x=>cbor.encode(x),decode:x=>cborDecoder.decode(x)},msgpack:mp};
const codecs={zstd:[x=>z.zstdCompressSync(x,{params:{[z.constants.ZSTD_c_compressionLevel]:3}}),z.zstdDecompressSync],br:[x=>z.brotliCompressSync(x,{params:{[z.constants.BROTLI_PARAM_QUALITY]:5}}),z.brotliDecompressSync],deflate:[z.deflateRawSync,z.inflateRawSync]};
const [compress,decompress]=codecs[comp], fmt=formats[ser];
const prefix='crypto_secretstream_xchacha20poly1305_', chunk=65536;
const key=new Uint8Array(32).fill(37); // Ключ только для изолированного замера.
const manifest={format:'dnd-dm-tools-pack',formatVersion:1,packId:corpus,version:1,title:'Синтетический набор',ruleset:'2024',dependencies:[]};
const record=(kind,i,data)=>({entityId:corpus+':'+kind+'-'+i,kind,name:{ru:'Запись '+i,en:'Record '+i},source:{name:'Синтетический источник',code:'SYN',pages:String(i%300+1)},data});
const words='магия лес река стены страж башня трава ловушка древняя путешествие проверка кубик туман встреча свет знание действие отряд тайник ступени огонь книга'.split(' ');
let seed=123456789;
function prose(n){return Array.from({length:n},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return words[(seed>>>8)%words.length]}).join(' ');}
const book=()=>Array.from({length:6000},(_,i)=>record('spell',i,{level:i%10,school:'Иллюзия',components:{v:true,s:i%2===1,m:i%4?'':'Перо'},time:'Действие',range:'30 футов',duration:'Минута',ritual:false,concentration:i%2===0,description:prose(60),upper:prose(12),classIds:[],subclassIds:[]}));
const audio=corpus==='campaign'?fs.readFileSync('tone.mp3'):null;
const camp=()=>[...Array.from({length:800},(_,i)=>[record('scene',i,{description:prose(20),noteId:'campaign:note-'+i,trackId:'campaign:track-0',encounterIds:[]}),record('note',i,{markdown:'# Сцена '+i+'\r\n\r\n'+prose(270)+'\n\n[Следующая](dnd:campaign:scene-'+((i+1)%800)+')'})]).flat(),record('track',0,{loop:true,normalAudioId:'campaign:asset-0',combatAudioId:'campaign:asset-1'}),...[0,1].map(i=>record('asset',i,{fileName:'test-'+i+'.mp3',mediaType:'audio/mpeg',byteLength:audio.length}))];
const entities=corpus==='book'?book():camp();
const span=n=>24+n+17*Math.max(1,Math.ceil(n/chunk));
const associated=(h,id)=>Buffer.concat([h,Buffer.from(id)]);
function write(fd,a,h,id){
  const crypt=s[prefix+'init_push'](key), ad=associated(h,id);
  fs.writeSync(fd,crypt.header);
  for(let i=0;i<Math.max(a.length,1);i+=chunk){
    fs.writeSync(fd,s[prefix+'push'](crypt.state,a.subarray(i,i+chunk),ad,i+chunk>=a.length?3:0));
  }
}
function diskRead(fd,offset,bytes){
  const b=Buffer.allocUnsafe(bytes);
  assert.equal(fs.readSync(fd,b,0,bytes,offset),bytes);
  return b;
}
function* read(fd,h,id,offset,bytes){
  const state=s[prefix+'init_pull'](diskRead(fd,offset,24),key), ad=associated(h,id);
  const end=offset+bytes;
  for(let p=offset+24;p<end;){
    const n=Math.min(chunk+17,end-p);
    const v=s[prefix+'pull'](state,diskRead(fd,p,n),ad);
    assert(v); p+=n; assert.equal(v.tag,p===end?3:0);
    yield v.message;
  }
}
function trial(){
  const times={}, start=performance.now(), packed=compress(fmt.encode(entities)), h=Buffer.alloc(32);
  h.write('DNDPACK\0');h.writeUInt16LE(1,8);Buffer.from(s.randombytes_buf(16)).copy(h,12);
  const sections=[{id:'entities',offset:0,length:span(packed.length),ser,comp}];
  if(audio)for(let i=0;i<2;i++)sections.push({id:'asset-'+i,offset:sections.at(-1).offset+sections.at(-1).length,length:span(audio.length),comp:'none'});
  const index=z.deflateRawSync(json.encode({manifest,sections}));
  h.writeUInt32LE(span(index.length),28);
  let fd=fs.openSync('trial.dndpack','w');fs.writeSync(fd,h);write(fd,index,h,'index');write(fd,packed,h,'entities');
  if(audio)for(let i=0;i<2;i++)write(fd,audio,h,'asset-'+i);
  fs.closeSync(fd);times.pack=performance.now()-start;
  fd=fs.openSync('trial.dndpack','r');const m=performance.now(), hdr=diskRead(fd,0,32), indexLen=hdr.readUInt32LE(28);
  const ix=json.decode(z.inflateRawSync(Buffer.concat([...read(fd,hdr,'index',32,indexLen)])));
  times.meta=performance.now()-m;
  const base=32+indexLen, r=ix.sections[0];
  const decoded=fmt.decode(decompress(Buffer.concat([...read(fd,hdr,r.id,base+r.offset,r.length)])));
  times.read=performance.now()-m;
  if(audio){
    const x=ix.sections[1], t=performance.now();let n=0;
    for(const data of read(fd,hdr,x.id,base+x.offset,x.length)){
      if(!n)times.first=performance.now()-t;
      n+=data.length;
    }
    times.audio=performance.now()-t;assert.equal(n,audio.length);
  }
  const bytes=fs.fstatSync(fd).size;fs.closeSync(fd);
  assert.equal(decoded.length,entities.length);
  return {bytes,...times};
}
(async()=>{await s.ready;trial();trial();const runs=Array.from({length:15},trial);
  const p95=Object.fromEntries(Object.keys(runs[0]).map(k=>[k,Number(runs.map(x=>x[k]).sort((a,b)=>a-b)[Math.ceil(runs.length*.95)-1].toFixed(3))]));
  console.log(JSON.stringify({corpus,ser,comp,...p95,rssMiB:Math.round(process.resourceUsage().maxRSS/1024),audioBytes:audio?.length}));
})().catch(e=>{console.error(e);process.exitCode=1;});
