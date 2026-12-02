import {DatabaseSync,backup} from 'node:sqlite';
import {mkdirSync,writeFileSync,copyFileSync,unlinkSync,chmodSync,readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash} from './file-store.mjs';

export async function backupData(source,destination){
  source=resolve(source);destination=resolve(destination);
  const lock=join(source,'backup.lock');writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  let live,snapshot;
  try{
    mkdirSync(destination,{mode:0o700});mkdirSync(join(destination,'files'),{mode:0o700});
    live=new DatabaseSync(join(source,'sandbox.sqlite'),{readOnly:true});
    await backup(live,join(destination,'sandbox.sqlite'));live.close();live=null;
    chmodSync(join(destination,'sandbox.sqlite'),0o600);
    snapshot=new DatabaseSync(join(destination,'sandbox.sqlite'),{readOnly:true});
    if(snapshot.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('BACKUP_INTEGRITY_FAILED');
    const keys=new Set();
    if(snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='works'").get()){
      const columns=snapshot.prepare('PRAGMA table_info(works)').all().map(c=>c.name);
      for(const row of snapshot.prepare('SELECT * FROM works').all()){
        for(const field of ['original_key','preview_key'])if(columns.includes(field)&&row[field])keys.add(row[field]);
        const job=JSON.parse(row.manifest);for(const a of [job.recipe?.upload,...(job.recipe?.portrait||[])].filter(Boolean))if(a.assetKey)keys.add(a.assetKey);
      }
    }
    for(const key of keys){
      if(!/^[a-f0-9]{64}$/.test(key))throw Error('INVALID_FILE');
      const target=join(destination,'files',key);copyFileSync(join(source,'files',key),target);chmodSync(target,0o600);
      if(hash(readFileSync(target))!==key)throw Error('BACKUP_FILE_CORRUPT');
    }
    writeFileSync(join(destination,'COMPLETE.json'),JSON.stringify({created:new Date().toISOString(),files:keys.size}),{mode:0o600});
    return {files:keys.size};
  }finally{snapshot?.close();live?.close();unlinkSync(lock);}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2]||!process.argv[3])throw Error('Usage: node src/backup.mjs DATA_DIRECTORY NEW_BACKUP_DIRECTORY');
  const result=await backupData(process.argv[2],process.argv[3]);console.log('Verified backup complete:',result.files,'private files');
}
