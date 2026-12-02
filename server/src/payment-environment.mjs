import {isAbsolute,resolve,relative,sep} from 'node:path';

export function paymentEnvironment(env=process.env){
  const environment=env.ALIPAY_ENV||(env.NODE_ENV==='production'?'production':'sandbox');
  if(!['sandbox','production'].includes(environment))throw Error('INVALID_PAYMENT_ENVIRONMENT');
  if(env.NODE_ENV==='production'&&environment!=='production')throw Error('PRODUCTION_CANNOT_USE_SANDBOX');
  if(environment==='production'){
    if(env.NODE_ENV!=='production')throw Error('PRODUCTION_REQUIRES_NODE_ENV');
    if(!env.PUBLIC_ORIGIN)throw Error('PRODUCTION_ORIGIN_REQUIRED');
    const u=new URL(env.PUBLIC_ORIGIN);
    if(u.protocol!=='https:'||u.origin!==env.PUBLIC_ORIGIN||u.hostname==='localhost'||/^\[|^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname))throw Error('INVALID_PRODUCTION_ORIGIN');
    if(!env.WISHLY_DATA_DIR||!isAbsolute(env.WISHLY_DATA_DIR))throw Error('PRODUCTION_DATA_DIRECTORY_REQUIRED');
    if(!env.ALIPAY_PRODUCTION_CONFIG||!isAbsolute(env.ALIPAY_PRODUCTION_CONFIG))throw Error('PRODUCTION_CONFIG_PATH_REQUIRED');
  }
  return {environment,sandbox:environment==='sandbox',database:environment==='production'?'production.sqlite':'sandbox.sqlite',enabled:environment==='sandbox'||env.PAYMENTS_ENABLED==='1'};
}
export function requireOutside(path,root){
  if(!path||!isAbsolute(path))throw Error('ABSOLUTE_PRIVATE_PATH_REQUIRED');
  const r=relative(resolve(root),resolve(path));if(!r||(!(r==='..'||r.startsWith('..'+sep))&&!isAbsolute(r)))throw Error('PRODUCTION_CONFIG_MUST_BE_OUTSIDE_PROJECT');
  return resolve(path);
}
