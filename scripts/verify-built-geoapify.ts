/** Maintained regression: clean-env build first, then runtime-only synthetic key.
 * node --import tsx scripts/verify-built-geoapify.ts <build-output> <evidence.json>
 */
import assert from "node:assert/strict";
import { mkdtempSync,readFileSync,readdirSync,writeFileSync,openSync,closeSync,rmSync,existsSync } from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join,dirname,basename} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import Database from "better-sqlite3";
import {demoTrip,demoItems} from "../src/data/demo-trip";
import {deriveSegmentSpecs} from "../src/domain/routing";
const output=resolve(process.argv[2]??".tripflow-build/runtime-geoapify"),evidence=resolve(process.argv[3]??".tripflow-build/runtime-geoapify-result.json");
if(readdirSync('.').some(x=>x==='.env'||x.startsWith('.env.')&&x!=='.env.example'))throw new Error('Isolated regression refuses checkout .env files');
const temporary=mkdtempSync(join(tmpdir(),'tripflow-runtime-key-')),databasePath=join(temporary,'synthetic.db');
const db=new Database(databasePath);
for(const file of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())for(const sql of readFileSync(join('drizzle',file),'utf8').split('--> statement-breakpoint'))if(sql.trim())db.exec(sql);
db.close();process.env.DATABASE_URL=databasePath;
const {SqliteTripRepository}=await import('../src/services/sqlite-trip-repository'),{seedDemoTrip}=await import('../src/db/seed-demo'),{getDb}=await import('../src/db/client');
await seedDemoTrip(new SqliteTripRepository());getDb().$client.close();
const segment=deriveSegmentSpecs(demoItems,demoTrip.timezone)[0];assert.ok(segment);
const base='http://127.0.0.1:14335',key='synthetic-runtime-'+randomUUID(),results:unknown[]=[];
const cases:Array<{route:string;body?:unknown}>=[
 {route:'/api/places/search?q=Cape%20Manzamo'}, {route:'/api/airports/search?q=synthetic%20airport'},
 {route:'/api/destinations/search?q=Synthetic'}, {route:'/api/places/nearby?lat=26.2&lng=127.7'},
 {route:'/api/places/resolve-map',body:{name:'Cape Manzamo',latitude:26.2,longitude:127.7}},
 {route:'/api/places/discover',body:{tripId:demoTrip.id,intent:{type:'discover_places',date:demoTrip.startDate,categories:['attraction'],geographicScope:'trip_context'}}},
 {route:'/api/routes/estimate',body:{tripId:demoTrip.id,from:{type:'tripItem',id:'hotel-1'},to:{type:'candidate',id:'candidate-1'},mode:'driving'}},
 {route:'/api/routes',body:{tripId:demoTrip.id,segmentId:segment.id,mode:'driving'}},
];
try{
 for(const mode of ['missing','success','error']){
  const calls=join(temporary,mode+'-calls.jsonl'),logPath=join(temporary,mode+'-server.log'),log=openSync(logPath,'w');
  const child=spawn(process.execPath,['--import',pathToFileURL(resolve('scripts/fixtures/geoapify-runtime-hook.mjs')).href,join(output,'server/entry.mjs')],{stdio:['ignore',log,log],env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,USERPROFILE:process.env.USERPROFILE,HOST:'127.0.0.1',PORT:'14335',DATABASE_URL:databasePath,...(mode==='missing'?{}:{GEOAPIFY_API_KEY:key}),GEOAPIFY_TEST_MODE:mode,GEOAPIFY_TEST_CALLS:calls}});
  try{
   for(let i=0;;i++){try{if((await fetch(base+'/api/ai/debug')).ok)break}catch{}if(i>60)throw new Error('Built server startup timeout');await new Promise(r=>setTimeout(r,250))}
   for(const c of mode==='success'?cases.slice(0,1):cases){
    const response=await fetch(base+c.route,c.body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c.body)}:undefined),text=await response.text();
    assert.ok(!text.includes(key),'API response exposed the synthetic key');
    const expected=mode==='missing'?503:mode==='success'?200:502;
    assert.equal(response.status,expected,`${mode} ${c.route}`);
    if(mode==='success')assert.equal(JSON.parse(text).results[0].providerPlaceId,'synthetic-cape');
    results.push({mode,route:c.route,status:response.status,keyExposed:false});
   }
  }finally{if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited}closeSync(log)}
  assert.ok(!readFileSync(logPath,'utf8').includes(key),'Server log exposed the synthetic key');
  const forwarded=existsSync(calls)?readFileSync(calls,'utf8').trim().split("\n").filter(Boolean).map(line=>JSON.parse(line)):[];
  assert.equal(forwarded.length,mode==='missing'?0:mode==='success'?1:cases.length,'Expected upstream call count');
  assert.ok(forwarded.every(call=>call.keyForwarded===true),'Runtime key was not forwarded on every provider request');
 }
 const walk=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(join(dir,x.name)):[join(dir,x.name)]);
 for(const file of walk(join(output,'client')))assert.ok(!readFileSync(file).includes(Buffer.from(key)),'Client asset exposed the runtime key');
 console.log(JSON.stringify({pass:true,assertions:results.length,allEightRoutes:true,keyLogged:false,keyInClientAssets:false}));
 writeFileSync(evidence,JSON.stringify({pass:true,runtimeOnlySyntheticKey:true,noLiveProvider:true,base,build:output,results,keyLogged:false,keyInClientAssets:false},null,2));
}finally{const target=resolve(temporary);if(dirname(target)!==resolve(tmpdir())||!basename(target).startsWith('tripflow-runtime-key-'))throw new Error('Unsafe temp cleanup');rmSync(target,{recursive:true,force:true})}
