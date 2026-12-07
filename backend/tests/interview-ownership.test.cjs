const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../routes/interview.js'),'utf8');
test('foreign interview sessions are denied before AI work', async () => {
 const handlers = new Map(); let aiCalls=0;
 const router={post:(p,...h)=>handlers.set('POST '+p,h.at(-1)),get:(p,...h)=>handlers.set('GET '+p,h.at(-1))};
 const db={from(table){assert.equal(table,'interview_sessions'); const filters={}; return {select(){return this},eq(k,v){filters[k]=v;return this},single(){assert.equal(filters.candidate_id,'attacker');return Promise.resolve({data:null})},update(){throw Error('unauthorized mutation')}}}};
 const ai=()=>{aiCalls++;throw Error('unexpected AI call')};
 vm.runInNewContext(source,{module:{exports:{}},console,require(name){if(name==='express')return {Router:()=>router};if(name==='multer')return Object.assign(()=>({single:()=>()=>{}}),{memoryStorage:()=>({})});if(name.includes('supabase'))return db;if(name.includes('middleware'))return {authenticate:()=>{}};return new Proxy({}, {get:()=>ai});}});
 for(const route of ['POST /answer','POST /answer/audio','POST /integrity','POST /end','GET /report/:id']){
   let status; const res={status(v){status=v;return this},json(){return this}};
   await handlers.get(route)({body:{session_id:'foreign',question_index:0,transcript:'sample answer'},params:{id:'foreign'},user:{id:'attacker'},file:{buffer:Buffer.from('x')}},res);
   assert.equal(status,404,route);
 }
 assert.equal(aiCalls,0);
});
