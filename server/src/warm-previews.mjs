import {readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {root,assetRoot} from './render.mjs';
import {PreviewCache} from './preview-cache.mjs';
const directory=resolve(process.env.WISHLY_DATA_DIR||join(root,'server','data'));
const cache=new PreviewCache({directory:join(directory,'previews')});
async function visit(folder){for(const e of readdirSync(folder,{withFileTypes:true})){const path=join(folder,e.name);if(e.isDirectory())await visit(path);else if(/\.(png|jpe?g|webp)$/i.test(e.name)){await cache.get(path,'thumb');await cache.get(path,'preview');}}}
await visit(assetRoot);console.log('Public watermarked previews prepared.');
