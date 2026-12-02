import { readFileSync,lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AlipaySdk } from 'alipay-sdk';
import { gatewayUrl } from './payments.mjs';
import {paymentEnvironment,requireOutside} from './payment-environment.mjs';

export const configPath=process.env.ALIPAY_SANDBOX_CONFIG||fileURLToPath(new URL('../.alipay-sandbox.json',import.meta.url));
export function loadSandbox(path=configPath) {
  const config=JSON.parse(readFileSync(path,'utf8'));
  const app=config.appIds?.[0],sellerId=config.sandboxAccounts?.partner?.userId;
  if(!app?.appId||!app.appPrivatePkcsKey||!app.alipayPublicKey||!sellerId) throw Error('Incomplete official sandbox configuration');
  const gateway=new AlipaySdk({appId:app.appId,privateKey:app.appPrivatePkcsKey,
    alipayPublicKey:app.alipayPublicKey,keyType:'PKCS1',signType:'RSA2',camelcase:false,gateway:gatewayUrl});
  return {gateway,appId:app.appId,sellerId};
}

export function loadProduction(path,{projectRoot=fileURLToPath(new URL('../../',import.meta.url)),sdkFactory=options=>new AlipaySdk(options)}={}){
  function privateFile(file){requireOutside(file,projectRoot);const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||(process.platform!=='win32'&&(stat.mode&0o077)))throw Error('INSECURE_PRODUCTION_CONFIG_FILE');return readFileSync(file,'utf8');}
  const config=JSON.parse(privateFile(path));
  if(config.environment!=='production'||!/^\d{16}$/.test(config.appId||'')||!/^\d{16}$/.test(config.sellerId||'')||config.keyType!=='PKCS1'||config.signType!=='RSA2')throw Error('INVALID_PRODUCTION_CONFIG');
  if('privateKey' in config||'appPrivateKey' in config||'appPrivatePkcsKey' in config)throw Error('PRODUCTION_KEYS_REQUIRE_PRIVATE_FILES');
  // Values are read by the application only. Never normalize, print or persist key material.
  const privateKey=privateFile(config.privateKeyFile),alipayPublicKey=privateFile(config.alipayPublicKeyFile);
  if(!/^[A-Za-z0-9+/=]+$/.test(privateKey)||! /^[A-Za-z0-9+/=]+$/.test(alipayPublicKey))throw Error('INVALID_PRODUCTION_KEY_FORMAT');
  const gateway=sdkFactory({appId:config.appId,privateKey,alipayPublicKey,keyType:'PKCS1',signType:'RSA2',camelcase:false,timeout:5000,gateway:'https://openapi.alipay.com/gateway.do'});
  return {gateway,appId:config.appId,sellerId:config.sellerId};
}

export function loadPaymentSettings(env=process.env){
  const mode=paymentEnvironment(env);
  if(mode.sandbox)return {...mode,configPath:env.ALIPAY_SANDBOX_CONFIG||configPath};
  return {...mode,configPath:env.ALIPAY_PRODUCTION_CONFIG};
}
