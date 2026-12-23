// node tests/sync.cjs
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const code=fs.readFileSync('sync.js','utf8').replace(/const url = .*?;/,"const url = 'https://test.invalid', key = 'mock';");
const {merge,validate}=vm.runInNewContext(code+'\nLedgerSync');
const doc=(...txns)=>({assets:[{id:'card'},{id:'cash'}],groups:[],categories:[],settings:{},txns});
const a={id:'a',assetId:'card',amount:100},b={id:'b',amount:200},c={id:'c',amount:300};
const paid={...a,assetId:'cash'};
assert.equal(merge(doc(a),doc(paid),doc(a,b)).txns[0].assetId,'cash');
assert.equal(merge(doc(a),doc(a,b),doc(a,b)).txns.length,2);
assert.equal(merge(doc(a),doc(),doc(a,b)).txns.length,1);
assert.throws(()=>merge(doc(a),doc(),doc(paid)));
assert.throws(()=>merge(doc(a),doc(paid),doc({...a,amount:400})));
assert.throws(()=>validate(doc(a,a)));
let server, offline=false, posts=0;
function device(seed){
 const m=new Map([['local',JSON.stringify(seed)],['ledger.private.v1.auth',JSON.stringify({uid:'test',expires:1e12})]]);
 const ctx={S:seed,KEY:'local',localStorage:{getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v)},
 document:{getElementById(){return {set textContent(t){if(process.env.DEBUG)console.log(t)}}},querySelector(){return null},addEventListener(){}},prompt:()=>String(seed.txns.length),confirm:()=>true,
 ACTS:{},navigator:{},AbortSignal,setInterval(){},addEventListener(){},applyTheme(){},ui:{},go(){},
 fetch:async(url,{method,body})=>{
   if(offline)throw Error('offline');
   let data=server;
   if(method!=='GET'){
     if(method==='POST'?!!server:!url.includes('rev=eq.'+server.rev+'&'))data=null;
     else{server=data=JSON.parse(body);posts++;}
   }
   return {ok:true,json:async()=>data?[data]:[]};
 }};
 vm.runInNewContext(code+'\nLedgerSync.init()',ctx);
 return {sync:ctx.ACTS.syncNow,edit:s=>{ctx.S=s;m.set('local',JSON.stringify(s));vm.runInNewContext('LedgerSync.changed()',Object.assign(ctx,{setTimeout(){},clearTimeout(){}}))},read:()=>ctx.S};
}
(async()=>{
 const sample=doc(a);sample.settings.sampleLoaded=true;
 sample.assets=['대출 A','대출 B','생활비 통장'].map(name=>({id:name,name}));
 await device(sample).sync();assert.equal(posts,0);
 const original=doc(a);original.settings.sampleLoaded=true;
 const phone=device(original), pc=device(doc(c));
 await phone.sync();await pc.sync();assert.equal(pc.read().txns[0].id,'a');
 phone.edit(doc(paid));pc.edit(doc(a,b));await phone.sync();await pc.sync();await phone.sync();
 assert.equal(phone.read().txns.length,2);assert.equal(pc.read().txns[0].assetId,'cash');
 offline=true;phone.edit(doc(paid,b,c));await phone.sync();assert.equal(posts,3);
 offline=false;await phone.sync();await pc.sync();assert.equal(pc.read().txns.length,3);
 await pc.sync();assert.equal(posts,4);
 phone.edit(doc(b,c));pc.edit(doc(a,b,c));await phone.sync();await pc.sync();
 assert.equal(posts,5);assert.equal(pc.read().txns.length,3);
 console.log('PASS merge, duplicate, manual reassignment, conflicts, first link, offline, retry, both directions');
})().catch(e=>{console.error(e);process.exitCode=1});
