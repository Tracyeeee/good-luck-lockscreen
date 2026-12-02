export function migrate(db,name,version,change){
  db.exec('CREATE TABLE IF NOT EXISTS schema_versions(name TEXT PRIMARY KEY, version INTEGER NOT NULL)');
  if((db.prepare('SELECT version FROM schema_versions WHERE name=?').get(name)?.version||0)>=version)return;
  db.exec('BEGIN IMMEDIATE');
  try{change();db.prepare('INSERT INTO schema_versions VALUES(?,?) ON CONFLICT(name) DO UPDATE SET version=excluded.version').run(name,version);db.exec('COMMIT');}
  catch(e){db.exec('ROLLBACK');throw e;}
}
export function addColumn(db,table,column,type){if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);}
