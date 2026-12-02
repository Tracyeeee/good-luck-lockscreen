import {DatabaseSync,backup} from 'node:sqlite';
import {mkdirSync,writeFileSync,copyFileSync,unlinkSync,chmodSync,readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash} from './file-store.mjs';

export async function backupData(source,destination,{database='sandbox.sqlite'}={}){
  if(!['sandbox.sqlite','production.sqlite'].includes(database))throw Error('INVALID_BACKUP_DATABASE');
  source=resolve(source);destination=resolve(destination);
  const lock=join(source,'backup.lock');writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  let live,snapshot;
  try{
    mkdirSync(destination,{mode:0o700});mkdirSync(join(destination,'files'),{mode:0o700});
    live=new DatabaseSync(join(source,database),{readOnly:true});
    await backup(live,join(destination,database));live.close();live=null;
    chmodSync(join(destination,database),0o600);
    snapshot=new DatabaseSync(join(destination,database),{readOnly:true});
    if(snapshot.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('BACKUP_INTEGRITY_FAILED');
    const keys=new Set();
    if(snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='works'").get()){
      const columns=snapshot.prepare('PRAGMA table_info(works)').all().map(c=>c.name);
      for(const row of snapshot.prepare('SELECT * FROM works').all()){
        for(const field of ['original_key','preview_key'])if(columns.includes(field)&&row[field])keys.add(row[field]);
        const job=JSON.parse(row.manifest);for(const a of [job.recipe?.upload,...(job.recipe?.portrait||[])].filter(Boolean))if(a.assetKey)keys.add(a.assetKey);
      }
    }
    if(snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='work_previews'").get())for(const p of snapshot.prepare('SELECT file_key FROM work_previews').all())keys.add(p.file_key);
    for(const key of keys){
      if(!/^[a-f0-9]{64}$/.test(key))throw Error('INVALID_FILE');
      const target=join(destination,'files',key);copyFileSync(join(source,'files',key),target);chmodSync(target,0o600);
      if(hash(readFileSync(target))!==key)throw Error('BACKUP_FILE_CORRUPT');
    }
    const assets=[];
    function copyAssets(relative=''){
      const folder=join(source,'assets',relative),target=join(destination,'assets',relative);mkdirSync(target,{recursive:true,mode:0o700});
      for(const entry of readdirSync(folder,{withFileTypes:true})){const name=join(relative,entry.name);if(entry.isSymbolicLink())throw Error('BACKUP_ASSET_SYMLINK');if(entry.isDirectory())copyAssets(name);else if(entry.isFile()){const bytes=readFileSync(join(source,'assets',name)),out=join(destination,'assets',name);writeFileSync(out,bytes,{mode:0o600});const digest=hash(bytes);if(hash(readFileSync(out))!==digest)throw Error('BACKUP_ASSET_CORRUPT');assets.push({path:name,sha256:digest});}}
    }
    if(existsSync(join(source,'assets')))copyAssets();
    writeFileSync(join(destination,'COMPLETE.json'),JSON.stringify({created:new Date().toISOString(),database,files:keys.size,assets}),{mode:0o600});
    return {files:keys.size};
  }finally{snapshot?.close();live?.close();unlinkSync(lock);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2]||!process.argv[3])throw Error('Usage: node src/backup.mjs DATA_DIRECTORY NEW_BACKUP_DIRECTORY');
  const result=await backupData(process.argv[2],process.argv[3],{database:process.argv[4]||'sandbox.sqlite'});console.log('Verified backup complete:',result.files,'private files');
}
