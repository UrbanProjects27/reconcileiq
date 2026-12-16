const {randomUUID,createHmac,timingSafeEqual}=require('node:crypto');
const access=require('./customer-access');
const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');
const {prepareImport,definitions}=require('./import');const {readLargeWorkbook}=require('./bulk-reader');
const {decodeState,encodeState}=require('./state-codec');
const {validateBankCustomers,validateAdviceFields,validateReturnFields,validateDebitFields}=require('./state');
const supported=['invoices','bank','returns'];
const syncNames={invoices:'sales',bank:'bank',returns:'returns'};
function validSyncConfig(config){return !!config && supported.includes(config.type) && !config.approvedSourceId && typeof config.name==='string' && new RegExp('^'+syncNames[config.type]+'\\.(xlsx|csv)$','i').test(config.name.trim());}
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const now=()=>new Date().toISOString();const later=ms=>new Date(Date.now()+ms).toISOString();
// Daily at 10 AM and 2 PM India time; UTC arithmetic is independent of
// the server timezone. A completed/manual run schedules the next future slot.
function nextCheck(timestamp=Date.now()){
  const date=new Date(timestamp),day=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
  for(const minutes of [270,510,1710]){const candidate=day+minutes*60000;if(candidate>timestamp)return new Date(candidate).toISOString();}
}
const headerValues=values=>{const result=values.map(v=>String(v ?? '').trim());while(result.length && !result.at(-1))result.pop();return result;};
function signRun(id,key){return createHmac('sha256',key).update('reconcileiq-auto-sync:'+id).digest('hex');}
function verifyRun(id,value,key){return /^[a-f0-9-]{36}$/i.test(String(id)) && !!key && /^[a-f0-9]{64}$/i.test(String(value)) && timingSafeEqual(Buffer.from(signRun(id,key),'hex'),Buffer.from(value,'hex'));}
function createAutoSync({db,onedrive,bulk,audit=async()=>{},env=process.env,enqueue}){
  const lock=db.kind==='postgres'?' FOR UPDATE':'';
  async function actor(query,id,session){
    const [user]=await query('SELECT id,name,role,active,must_change,buyer_group_ids FROM app_users WHERE id=$1',[id]);
    if(!user?.active || user.must_change || user.role!=='admin')fail(403,'Only active administrators can manage or run automatic OneDrive sync.');
    if(session?.token_hash){const [valid]=await query('SELECT user_id FROM app_sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at > $3',[session.token_hash,id,now()]);if(!valid)fail(403,'Sign in again before changing synchronization.');}
    return user;
  }
  const checkpoint=item=>item.cTag || item.eTag || '';
  async function list(user){
    await actor(db.query,user.id,user);
    const all=await db.query('SELECT * FROM sync_sources ORDER BY next_run_at');
    const sources=all.filter(source=>validSyncConfig(JSON.parse(source.config))),ids=new Set(sources.map(source=>source.id));
    const runs=(await db.query('SELECT id,source_id,status,summary,error,created_at,updated_at FROM sync_runs ORDER BY created_at DESC LIMIT 30')).filter(run=>ids.has(run.source_id)).map(run=>({...run,summary:JSON.parse(run.summary)}));
    return {scoped:false,templates:[],sources:sources.map(({config,user_id,lease_until,version,last_tag,...source})=>({...source,config:JSON.parse(config)})),runs};
  }
  async function save(user,input,origin){
    await actor(db.query,user.id,user);
    if(input.approvedSourceId!==undefined)fail(400,'Buyer-group sync copies are no longer supported. Only the three shared bank, sales and returns mappings are available.');
    if(!supported.includes(input.type))fail(400,'Automatic sync supports only bank, sales and returns. Other registers require manual import.');
    const job=await bulk.get(user,input.jobId);if(job.status!=='ready')fail(409,'Prepare a fresh workbook before saving its automatic sync mapping.');
    if(!validSyncConfig({type:input.type,name:job.info.name}))fail(400,'Use bank.xlsx, sales.xlsx or returns.xlsx (or the same-named CSV file) for the selected register.');
    const sheet=job.info.sheets.find(sheet=>sheet.key===input.sheetKey);if(!sheet || sheet.error)fail(400,'Choose a readable worksheet.');
    const projected=await bulk.project(user,input),[current]=await db.query('SELECT data FROM workspace WHERE id=1');
    const preview=prepareImport(projected,decodeState(current.data),{reviewConflicts:true});if(preview.counts.invalid)fail(400,preview.errors[0]?.message || 'Fix the mapping before enabling automatic sync.');
    const header=sheet.rows[input.startRow-2];if(!header || input.startRow<2)fail(400,'Automatic sync requires a header row within the first 50 worksheet rows.');
    const mapping=Object.fromEntries(definitions[input.type].fields.filter(field=>Number.isInteger(input.mapping?.[field.key]) && input.mapping[field.key]>=0 && input.mapping[field.key]<100).map(field=>[field.key,input.mapping[field.key]]));
    const config={name:job.info.name,sheetName:sheet.name,type:input.type,mapping,startRow:input.startRow,dateFormat:input.dateFormat || 'dmy',invoiceRows:input.invoiceRows || 'single',headers:headerValues(header)},fileId=job.file_id;
    const id=await db.transaction(async query=>{
      await query('SELECT id FROM workspace WHERE id=1'+lock);await actor(query,user.id,user);
      const all=await query('SELECT id,user_id,file_id,config FROM sync_sources');
      const existing=all.find(source=>{const config=JSON.parse(source.config);return config.type===input.type && !config.approvedSourceId;});
      if(!existing && all.length>=3)fail(400,'Only three automatic sync mappings are allowed: bank, sales and returns.');
      const id=existing?.id || randomUUID();
      if(existing)await query('UPDATE sync_sources SET user_id=$1,config=$2,version=$3,enabled=1,last_tag=$4,next_run_at=$5,lease_until=$6,status=$7,file_id=$8 WHERE id=$9',[user.id,JSON.stringify(config),randomUUID(),'',now(),'','pending',fileId,id]);
      else await query('INSERT INTO sync_sources(id,user_id,file_id,config,version,next_run_at) VALUES($1,$2,$3,$4,$5,$6)',[id,user.id,fileId,JSON.stringify(config),randomUUID(),now()]);
      await audit(query,user,'sync.enabled',{sourceId:id,name:config.name,type:config.type});return id;
    });
    await dispatch(origin,id);return {id};
  }
  async function control(user,id,action,origin){
    if(!['pause','resume','run'].includes(action))fail(400,'Choose pause, resume or run.');
    await db.transaction(async query=>{
      await query('SELECT id FROM workspace WHERE id=1'+lock);await actor(query,user.id,user);
      const [source]=await query('SELECT * FROM sync_sources WHERE id=$1',[id]);if(!source)fail(404,'Sync mapping not found.');
      if(!validSyncConfig(JSON.parse(source.config)))fail(400,'Only the shared bank, sales and returns mappings can be controlled.');
      if(action!=='run')await query('UPDATE sync_sources SET enabled=$1,user_id=$2,version=$3,last_tag=$4,next_run_at=$5,status=$6,lease_until=$7 WHERE id=$8',[action==='pause'?0:1,user.id,randomUUID(),'',now(),action==='pause'?'paused':'pending','',id]);
      else {if(!source.enabled)fail(409,'Resume this mapping before running it.');await query('UPDATE sync_sources SET next_run_at=$1,last_tag=$2 WHERE id=$3',[now(),'',id]);}
      await audit(query,user,'sync.'+action,{sourceId:id});
    });
    if(action!=='pause')await dispatch(origin,id);return {ok:true};
  }
  async function dispatch(origin,onlyId){
    if(!env.ONEDRIVE_TOKEN_KEY)fail(503,'OneDrive must be configured before synchronization.');
    const jobs=await db.transaction(async query=>{
      await query('SELECT id FROM workspace WHERE id=1'+lock);
      await query('UPDATE sync_runs SET status=$1,error=$2,updated_at=$3 WHERE status IN ($4,$5) AND created_at < $6',['failed','Sync timed out; it will retry on the next scheduled check.',now(),'queued','processing',later(-16*60*1000)]);
      const due=await query('SELECT * FROM sync_sources WHERE enabled=1 AND next_run_at <= $1 AND lease_until < $2'+(onlyId?' AND id=$3':'')+' ORDER BY next_run_at LIMIT 20',[now(),now(),...(onlyId?[onlyId]:[])]);
      const jobs=[],types=new Set();
      for(const source of due){
        const config=JSON.parse(source.config);if(!validSyncConfig(config) || types.has(config.type))continue;
        try{await actor(query,source.user_id);}catch(error){if(error.status===403)continue;throw error;}
        types.add(config.type);
        const id=randomUUID();await query('UPDATE sync_sources SET lease_until=$1,next_run_at=$2,status=$3 WHERE id=$4',[later(16*60*1000),nextCheck(),'queued',source.id]);
        await query('INSERT INTO sync_runs(id,source_id,source_version,status,summary,error,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,source.id,source.version,'queued','{}','',now(),now()]);jobs.push({id,sourceId:source.id,version:source.version});
      }
      await query('DELETE FROM sync_runs WHERE created_at < $1 AND status NOT IN ($2,$3)',[later(-7*86400000),'queued','processing']);
      // Expired staging files have a six-hour lifetime. Clean them even when
      // nobody opens the import screen; active, valid preparation is retained.
      await query('UPDATE import_jobs SET status=$1,error=$2 WHERE status IN ($3,$4) AND updated_at < $5',['failed','The preparation timed out. Prepare the file again.','queued','processing',later(-16*60*1000)]);
      await query('DELETE FROM import_chunks WHERE job_id IN (SELECT id FROM import_jobs WHERE status=$1 AND updated_at < $2)',['failed',later(-16*60*1000)]);
      await query('DELETE FROM import_jobs WHERE expires_at < $1 AND status NOT IN ($2,$3)',[now(),'queued','processing']);
      return jobs;
    });
    await Promise.all(jobs.map(async job=>{
      try{
        if(enqueue)await enqueue(job.id);
        else {const response=await fetch(new URL('/.netlify/functions/sync-worker',origin),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:job.id,signature:signRun(job.id,env.ONEDRIVE_TOKEN_KEY)}),redirect:'error',signal:AbortSignal.timeout(5000)});if(response.status!==202)throw Error('Background sync could not start.');}
      }catch{
        await db.query('UPDATE sync_runs SET status=$1,error=$2,updated_at=$3 WHERE id=$4 AND status=$5',['failed','Background sync could not start; it will retry at the next scheduled check.',now(),job.id,'queued']);
        await db.query('UPDATE sync_sources SET lease_until=$1,status=$2 WHERE id=$3 AND version=$4',['','failed',job.sourceId,job.version]);
      }
    }));return {queued:jobs.length};
  }
  async function run(id){
    const [job]=await db.query('UPDATE sync_runs SET status=$1,updated_at=$2 WHERE id=$3 AND status=$4 RETURNING *',['processing',now(),id,'queued']);if(!job)return;
    let filename;
    try{
      const [source]=await db.query('SELECT * FROM sync_sources WHERE id=$1',[job.source_id]);
      if(!source?.enabled || source.version!==job.source_version)fail(409,'The sync mapping was paused or changed.');
      const user=await actor(db.query,source.user_id);const config=JSON.parse(source.config);
      if(!validSyncConfig(config))fail(400,'Automatic sync supports only the shared bank, sales and returns files.');
      const item=await onedrive.sourceFile(source.file_id);const tag=item.cTag || item.eTag || '';
      if(!validSyncConfig({...config,name:item.name}))fail(400,'The source file was renamed. Automatic sync supports only bank, sales and returns files.');
      const initialCheckpoint=checkpoint(item);
      let result={counts:{added:0,skipped:0,updated:0,review:0,unmatched:0},reviews:[],warnings:[],unchanged:true};
      if(!initialCheckpoint || initialCheckpoint!==source.last_tag){
        filename=path.join(os.tmpdir(),'reconcileiq-sync-'+id+(/\.csv$/i.test(item.name)?'.csv':'.xlsx'));
        await onedrive.downloadTo(source.file_id,filename);
        let selectedKey,found=false,header,bytes=0;const rows=[],sourceRows=[];
        await readLargeWorkbook(filename,async sheet=>{if(sheet.name===config.sheetName){selectedKey=sheet.key;found=true;}},async(key,batch)=>{
          if(key!==selectedKey)return;
          for(const row of batch){
            if(row.n===config.startRow-1)header=headerValues(row.v);
            if(row.n<config.startRow)continue;
            const values=[];for(const column of Object.values(config.mapping))values[column]=row.v[column] ?? '';
            for(let i=0;i<values.length;i++)values[i]??='';bytes+=Buffer.byteLength(JSON.stringify(values));
            if(bytes>40*1024*1024)fail(400,'The selected sync columns exceed the 40 MB capacity.');rows.push(values);sourceRows.push(row.n);
          }
        },async()=>{},async(key,message)=>{if(key===selectedKey)fail(400,message);});
        if(!found)fail(400,'The saved worksheet is missing. Prepare the workbook and save its mapping again.');
        if(JSON.stringify(header)!==JSON.stringify(config.headers))fail(400,'The worksheet headers changed. Review and save the column mapping again.');
        if(!rows.length)fail(400,'The selected worksheet has no data rows. Existing app records were kept.');
        const latest=await onedrive.sourceFile(source.file_id);
        if(!validSyncConfig({...config,name:latest.name}))fail(400,'The source file was renamed during the check. Review its mapping.');
        if(tag && (latest.cTag || latest.eTag || '')!==tag)fail(409,'The source file changed during download. It will be retried at the next check.');
        result={input:{type:config.type,rows,sourceRows,mapping:config.mapping,startRow:config.startRow,dateFormat:config.dateFormat,invoiceRows:config.invoiceRows,vendorName:config.vendorName,bulk:true},unchanged:false};
      }
      await db.transaction(async query=>{
        const [workspace]=await query('SELECT '+(result.input?'revision,data':'revision')+' FROM workspace WHERE id=1'+lock);
        const [currentSource]=await query('SELECT * FROM sync_sources WHERE id=$1',[source.id]);
        if(!currentSource?.enabled || currentSource.version!==job.source_version)fail(409,'The sync mapping was paused or changed.');
        const currentUser=await actor(query,user.id);
        const before=result.input?decodeState(workspace.data):null;
        const currentCheckpoint=checkpoint(item);
        if(result.unchanged && currentCheckpoint!==initialCheckpoint)fail(409,'Access or invoices changed during the check. The next check will retry.');
        if(result.input){
          let input=result.input;
          result=input.rows.length?prepareImport(input,access.filterState(before,currentUser),{reviewConflicts:true}):{counts:{added:0,skipped:0,updated:0,invalid:0,review:0,unmatched:0},reviews:[],warnings:[],canImport:false};
          if(result.counts.invalid)fail(400,result.errors.slice(0,5).map(e=>`${e.row?'Row '+e.row+': ':''}${e.message}`).join(' '));
          if(result.canImport){
            access.assertImportScope(result.state,currentUser,before);result.state=access.mergeState(before,result.state,currentUser);
            validateBankCustomers(result.state,before);validateAdviceFields(result.state,before);validateReturnFields(result.state,before);validateDebitFields(result.state,before);
            const encoded=encodeState(result.state);
            await query('INSERT INTO workspace_snapshots(revision,data,created_at) VALUES($1,$2,$3) ON CONFLICT(revision) DO NOTHING',[workspace.revision,workspace.data,now()]);
            await query('UPDATE workspace SET data=$1,revision=revision+1 WHERE id=1',[encoded]);
            await query('DELETE FROM workspace_snapshots WHERE revision < $1',[workspace.revision+1-(encoded.startsWith('gzip:')?20:100)]);
            await audit(query,currentUser,'workspace.auto_synced',{sourceId:source.id,type:config.type,revision:workspace.revision+1,counts:result.counts});
          }
        }
        const review=!!(result.counts.review || result.counts.unmatched),status=review?'review':'success';
        const summary={name:config.name,type:config.type,counts:result.counts,reviews:result.reviews || [],warnings:result.warnings || [],unchanged:!!result.unchanged};
        await query('UPDATE sync_runs SET status=$1,summary=$2,updated_at=$3 WHERE id=$4',[status,JSON.stringify(summary),now(),id]);
        await query('UPDATE sync_sources SET last_tag=$1,last_success=$2,lease_until=$3,status=$4 WHERE id=$5 AND version=$6',[review?'':currentCheckpoint,now(),'',status,source.id,job.source_version]);
      });
    }catch(error){
      const message=error.status?error.message:'Synchronization could not complete. It will retry on the next scheduled check.';
      await db.query('UPDATE sync_runs SET status=$1,error=$2,updated_at=$3,summary=$4 WHERE id=$5',['failed',message.slice(0,2000),now(),'{}',id]);
      await db.query('UPDATE sync_sources SET lease_until=$1,status=$2 WHERE id=$3 AND version=$4',['','failed',job.source_id,job.source_version]);
      console.error('Automatic sync failed:',JSON.stringify({id,code:error.status || 'SYNC_FAILED'}));
    }finally{if(filename)try{await fs.unlink(filename);}catch(error){if(error.code!=='ENOENT')console.error('Sync temporary file cleanup failed.');}}
  }
  return {list,save,control,dispatch,run};
}
module.exports={createAutoSync,signRun,verifyRun,headerValues,supported,nextCheck,validSyncConfig};
