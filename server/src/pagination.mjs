export function cursorPage(rows,limit=20){
  const more=rows.length>limit,items=rows.slice(0,limit),last=items.at(-1);
  return {items,nextCursor:more?Buffer.from(JSON.stringify([last.created,last.id])).toString('base64url'):null};
}
export function readCursor(cursor){
  if(!cursor)return [Number.MAX_SAFE_INTEGER,'\uffff'];
  try{if(cursor.length>200||!/^[A-Za-z0-9_-]+$/.test(cursor))throw Error();const v=JSON.parse(Buffer.from(cursor,'base64url').toString());if(!Array.isArray(v)||v.length!==2||!Number.isSafeInteger(v[0])||typeof v[1]!=='string'||!/^(?:SB|PR)?[a-f0-9]{32,64}$/.test(v[1]))throw Error();return v;}catch{throw Error('INVALID_CURSOR');}
}
