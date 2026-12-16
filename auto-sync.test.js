const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');
const {openDatabase,postgresSchema,qualifySql,initialize}=require('./lib/database');const {createUser}=require('./lib/auth');
const {createAutoSync,signRun,verifyRun,nextCheck}=require('./lib/auto-sync');const {emptyState}=require('./lib/state');const {decodeState}=require('./lib/state-codec');
const config={name:'bank.csv',sheetName:'CSV',type:'bank',mapping:{ref:3,date:1,amount:4,customer:5,narration:2,bankName:0},startRow:2,dateFormat:'iso',invoiceRows:'single',headers:['Bank','Date','Narration','Transaction ID','Amount','Customer Name']};
const header=config.headers.join(',');const row=(ref,amount=100,buyer='Buyer')=>`ICICI,2026-11-04,NEFT transfer,${ref},${amount},${buyer}`;
async function fixture(t,engine){
  let db;if(engine==='postgres'){const {PGlite}=require('@electric-sql/pglite');const pg=await PGlite.create();await pg.exec(postgresSchema('reconcileiq'));db={kind:'postgres',query:async(sql,p=[])=> (await pg.query(qualifySql(sql,'reconcileiq'),p)).rows,transaction:fn=>pg.transaction(tx=>fn(async(sql,p=[])=> (await tx.query(qualifySql(sql,'reconcileiq'),p)).rows)),close:()=>pg.close()};await initialize(db);}else db=await openDatabase({url:'',filename:':memory:'});t.after(()=>db.close());
  const user=await createUser(db,{email:'sync@example.com',name:'Sync admin',password:'Safe-sync-test-password',role:'admin',mustChange:false});
  let contents=header+'\n'+row('SYNC-1'),tag='v1',downloads=0;const queued=[];
  const bulk={get:async()=>({status:'ready',file_id:'file-test',info:{name:'bank.csv',sheets:[{key:'0',name:'CSV',rows:[config.headers]}]}}),project:async(user,input)=>({...input,rows:[['ICICI','2026-11-04','NEFT transfer','SYNC-1',100,'Buyer']],bulk:true})};
  const service=createAutoSync({db,bulk,env:{ONEDRIVE_TOKEN_KEY:'1'.repeat(64)},enqueue:async id=>queued.push(id),onedrive:{sourceFile:async()=>({name:'bank.csv',cTag:tag}),downloadTo:async(id,filename)=>{downloads++;await fs.writeFile(filename,contents);}}});
  await db.query('INSERT INTO sync_sources(id,user_id,file_id,config,version,next_run_at) VALUES($1,$2,$3,$4,$5,$6)',['source-test',user.id,'file-test',JSON.stringify(config),'version-1','2000-01-01']);
  const due=()=>db.query('UPDATE sync_sources SET next_run_at=$1 WHERE id=$2',['2000-01-01','source-test']);
  const run=async()=>{await due();await service.dispatch('http://localhost');await service.run(queued.at(-1));};
  const state=async()=>decodeState((await db.query('SELECT data FROM workspace WHERE id=1'))[0].data);
  return {db,user,service,queued,due,run,state,change:(text,nextTag)=>{contents=text;tag=nextTag;},downloads:()=>downloads};
}
test('automatic sync signatures cannot be replayed as bulk-import signatures',()=>{
  const id=require('node:crypto').randomUUID(),key='1'.repeat(64);assert.equal(verifyRun(id,signRun(id,key),key),true);assert.equal(verifyRun(id,require('./lib/bulk-import').signature(id,key),key),false);assert.equal(verifyRun(id,'invalid',key),false);
});
for(const engine of ['sqlite','postgres']){
  test(`only administrators can manage sync and legacy editor jobs cannot commit [${engine}]`,async t=>{
    const f=await fixture(t,engine);
    for(const role of ['editor','viewer']){
      const user=await createUser(f.db,{email:role+'@example.com',name:role,password:'Safe-sync-test-password',role,mustChange:false});
      await assert.rejects(()=>f.service.list(user),/administrators/);
      await assert.rejects(()=>f.service.save(user,{approvedSourceId:'source-test'}),/administrators/);
      for(const action of ['pause','resume','run'])await assert.rejects(()=>f.service.control(user,'source-test',action),/administrators/);
    }
    await f.service.dispatch('http://localhost');await f.db.query('UPDATE app_users SET role=$1 WHERE id=$2',['editor',f.user.id]);
    await f.service.run(f.queued[0]);assert.equal((await f.state()).bank.length,0);
    assert.match((await f.db.query('SELECT error FROM sync_runs'))[0].error,/administrators/);
  });
  test(`automatic sync rejects vendor registers, copied mappings and mismatched filenames [${engine}]`,async t=>{
    const f=await fixture(t,engine),input={jobId:'test',sheetKey:'0',...config};
    for(const type of ['vendorSales','vendorRTV','debitNotes','customerTerms','priceReturns','advice'])await assert.rejects(()=>f.service.save(f.user,{...input,type}),/only bank, sales and returns/);
    await assert.rejects(()=>f.service.save(f.user,{approvedSourceId:'source-test'}),/no longer supported/);
    await assert.rejects(()=>f.service.save(f.user,{...input,type:'invoices'}),/Use bank.xlsx/);
    await f.db.query('UPDATE sync_sources SET config=$1 WHERE id=$2',[JSON.stringify({...config,approvedSourceId:'legacy'}),'source-test']);
    assert.equal((await f.service.dispatch('http://localhost')).queued,0);
    await f.db.query('UPDATE sync_sources SET config=$1 WHERE id=$2',[JSON.stringify({...config,type:'vendorSales'}),'source-test']);
    assert.equal((await f.service.dispatch('http://localhost')).queued,0);
  });
  test(`mapping slots are shared across file IDs and limited to three register types [${engine}]`,async t=>{
    const f=await fixture(t,engine);let name='bank.csv',file='replacement';
    const service=createAutoSync({db:f.db,env:{ONEDRIVE_TOKEN_KEY:'1'.repeat(64)},enqueue:async()=>{},bulk:{get:async()=>({status:'ready',file_id:file,info:{name,sheets:[{key:'0',name:'CSV',rows:[config.headers]}]}}),project:async()=>({type:'bank',mapping:config.mapping,startRow:2,dateFormat:'iso',rows:[['ICICI','2026-11-04','NEFT','SYNC-1',100,'Buyer']]})}});
    for(const type of ['bank','invoices','returns']){name={bank:'bank.csv',invoices:'sales.xlsx',returns:'returns.xlsx'}[type];const saved=await service.save(f.user,{...config,type,sheetKey:'0'},'http://localhost');if(type==='bank')assert.equal(saved.id,'source-test');}
    file='another-file';name='bank.xlsx';assert.equal((await service.save(f.user,{...config,sheetKey:'0'},'http://localhost')).id,'source-test');
    const sources=await f.db.query('SELECT file_id,config FROM sync_sources');assert.equal(sources.length,3);assert.equal(new Set(sources.map(s=>JSON.parse(s.config).type)).size,3);assert.equal(sources.find(s=>JSON.parse(s.config).type==='bank').file_id,'another-file');
  });
  test(`worker rechecks admin access after downloading and preserves financial data on revocation [${engine}]`,async t=>{
    const f=await fixture(t,engine),queued=[];
    const service=createAutoSync({db:f.db,env:{ONEDRIVE_TOKEN_KEY:'1'.repeat(64)},enqueue:async id=>queued.push(id),onedrive:{sourceFile:async()=>({name:'bank.csv',cTag:'v1'}),downloadTo:async(id,filename)=>{await fs.writeFile(filename,header+'\n'+row('BLOCKED'));await f.db.query('UPDATE app_users SET role=$1 WHERE id=$2',['editor',f.user.id]);}}});
    await service.dispatch('http://localhost');await service.run(queued[0]);assert.equal((await f.state()).bank.length,0);assert.equal((await f.db.query('SELECT revision FROM workspace'))[0].revision,0);assert.match((await f.db.query('SELECT error FROM sync_runs'))[0].error,/administrators/);
  });
  test(`saving sync mappings validates fields, reuses the file mapping and invalidates stale versions [${engine}]`,async t=>{
    const f=await fixture(t,engine);const input={jobId:'test-job',sheetKey:'0',...config,mapping:{...config.mapping,unknownField:99999999}};
    const saved=await f.service.save(f.user,input,'http://localhost');assert.equal(saved.id,'source-test');
    assert.equal((await f.service.list(f.user)).sources.length,1);assert.equal((await f.service.list(f.user)).sources[0].config.mapping.unknownField,undefined);
    await f.service.run(f.queued.at(-1));assert.equal((await f.state()).bank.length,1);
    await assert.rejects(()=>f.service.save(f.user,{...input,type:'advice'},'http://localhost'),/only bank, sales and returns/);
    await assert.rejects(()=>f.service.save(f.user,{...input,mapping:{date:1,amount:4,customer:5}},'http://localhost'),/Map Bank reference/);
  });
  test(`automatic bank sync imports new rows, skips duplicate files and reviews changes without overwriting allocations [${engine}]`,async t=>{
    const f=await fixture(t,engine);await f.run();assert.equal((await f.state()).bank.length,1);assert.equal((await f.service.list(f.user)).runs[0].status,'success');
    await f.run();assert.equal(f.downloads(),1);assert.equal((await f.db.query('SELECT revision FROM workspace WHERE id=1'))[0].revision,1);
    f.change(header+'\n'+row('SYNC-1',200)+'\n'+row('SYNC-2',50),'v2');await f.run();
    const state=await f.state();assert.equal(state.bank.length,2);assert.equal(state.bank.find(r=>r.ref==='SYNC-1').amount,100);
    const last=(await f.service.list(f.user)).runs[0];assert.equal(last.status,'review');assert.equal(last.summary.counts.review,1);assert.equal(last.summary.counts.added,1);assert.equal(last.summary.reviews[0].identifier,'SYNC-1');
    assert.equal(last.summary.reviews[0].changes[0].source,200);await f.run();assert.equal((await f.state()).bank.length,2);
  });
  test(`sync rejects shifted headers and invalid rows, retains removed records and checks fresh admin access [${engine}]`,async t=>{
    const f=await fixture(t,engine);await f.run();f.change(header.replace('Narration','Different header')+'\n'+row('SYNC-2'),'v2');await f.run();
    assert.equal((await f.state()).bank.length,1);assert.match((await f.service.list(f.user)).runs[0].error,/headers changed/);
    f.change(header+'\n'+row('SYNC-2',0),'v3');await f.run();assert.equal((await f.state()).bank.length,1);assert.equal((await f.service.list(f.user)).runs[0].status,'failed');
    f.change(header+'\n'+row('SYNC-2',50),'v4');await f.run();assert.equal((await f.state()).bank.length,2);
    await f.db.query('UPDATE app_users SET role=$1 WHERE id=$2',['viewer',f.user.id]);f.change(header+'\n'+row('SYNC-3'),'v5');await f.run();assert.equal((await f.state()).bank.length,2);await assert.rejects(()=>f.service.list(f.user),/administrators/);assert.equal(f.queued.length,4);
  });
  test(`sync queue leases, pause and version checks prevent duplicate or cancelled commits [${engine}]`,async t=>{
    const f=await fixture(t,engine);await f.service.dispatch('http://localhost');
    const next=new Date((await f.db.query('SELECT next_run_at FROM sync_sources'))[0].next_run_at);assert.ok([4,8].includes(next.getUTCHours()));assert.equal(next.getUTCMinutes(),30);assert.equal(next.getUTCSeconds(),0);assert.ok(next.getTime()>Date.now());
    await f.due();await f.service.dispatch('http://localhost');assert.equal(f.queued.length,1);
    await f.service.control(f.user,'source-test','pause','http://localhost');await f.service.run(f.queued[0]);assert.equal((await f.state()).bank.length,0);
    await f.db.query('UPDATE sync_sources SET lease_until=$1 WHERE id=$2',['','source-test']);await f.service.control(f.user,'source-test','resume','http://localhost');await f.service.run(f.queued.at(-1));await f.service.run(f.queued.at(-1));assert.equal((await f.state()).bank.length,1);
    assert.equal((await f.db.query('SELECT revision FROM workspace WHERE id=1'))[0].revision,1);
  });
}

test('next automatic sync uses 10 AM and 2 PM IST daily across exact slots, overnight, month and year boundaries',()=>{
  for(const [from,to] of [
    ['2026-11-27T04:29:59.999Z','2026-11-27T04:30:00.000Z'],
    ['2026-11-27T04:30:00.000Z','2026-11-27T08:30:00.000Z'],
    ['2026-11-27T08:29:59.999Z','2026-11-27T08:30:00.000Z'],
    ['2026-11-27T08:30:00.000Z','2026-11-28T04:30:00.000Z'],
    ['2026-11-30T23:59:59.999Z','2026-12-01T04:30:00.000Z'],
    ['2026-12-31T23:59:59.999Z','2027-01-01T04:30:00.000Z']
  ])assert.equal(nextCheck(Date.parse(from)),to);
});

for(const engine of ['sqlite','postgres'])test(`scheduled maintenance retains recent checks, financial history and live import staging [${engine}]`,async t=>{
  const f=await fixture(t,engine);await f.db.query('UPDATE sync_sources SET enabled=0');const old=new Date(Date.now()-8*86400000).toISOString(),recent=new Date().toISOString();
  for(const [id,status,created] of [['old-success','success',old],['old-review','review',old],['old-failed','failed',old],['recent','success',recent],['active','processing',recent]])await f.db.query('INSERT INTO sync_runs(id,source_id,source_version,status,summary,error,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,'source-test','version-1',status,'{}','',created,created]);
  for(const [id,status,expires] of [['expired','ready',old],['fresh','ready',new Date(Date.now()+3600000).toISOString()],['running','processing',old]]){await f.db.query('INSERT INTO import_jobs(id,user_id,file_id,status,info,error,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,f.user.id,'file',status,'{}','',old,recent,expires]);await f.db.query('INSERT INTO import_chunks(job_id,sheet_key,chunk_index,data) VALUES($1,$2,$3,$4)',[id,'0',0,'chunk']);}
  for(const [id,expires] of [['stalled-expired',old],['stalled-live',new Date(Date.now()+3600000).toISOString()]]){await f.db.query('INSERT INTO import_jobs(id,user_id,file_id,status,info,error,created_at,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,f.user.id,'file','processing','{}','',old,old,expires]);await f.db.query('INSERT INTO import_chunks(job_id,sheet_key,chunk_index,data) VALUES($1,$2,$3,$4)',[id,'0',0,'stalled-chunk']);}
  await f.db.query('INSERT INTO workspace_snapshots(revision,data,created_at) VALUES($1,$2,$3)',[0,'{}',old]);await f.db.query('INSERT INTO audit_events(id,actor_id,actor_name,action,detail,created_at) VALUES($1,$2,$3,$4,$5,$6)',['audit-old',f.user.id,'Admin','test','{}',old]);const before=(await f.db.query('SELECT data FROM workspace WHERE id=1'))[0].data;
  await f.service.dispatch('http://localhost');assert.deepEqual((await f.db.query('SELECT id FROM sync_runs ORDER BY id')).map(row=>row.id),['active','recent']);assert.deepEqual((await f.db.query('SELECT id FROM import_jobs ORDER BY id')).map(row=>row.id),['fresh','running','stalled-live']);assert.equal((await f.db.query('SELECT status FROM import_jobs WHERE id=$1',['stalled-live']))[0].status,'failed');assert.equal((await f.db.query('SELECT * FROM import_chunks')).length,2);assert.equal((await f.db.query('SELECT * FROM workspace_snapshots')).length,1);assert.equal((await f.db.query('SELECT * FROM audit_events')).length,1);assert.equal((await f.db.query('SELECT data FROM workspace WHERE id=1'))[0].data,before);
});
