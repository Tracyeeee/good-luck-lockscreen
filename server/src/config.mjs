import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AlipaySdk } from 'alipay-sdk';
import { gatewayUrl } from './payments.mjs';

export const configPath=process.env.ALIPAY_SANDBOX_CONFIG||fileURLToPath(new URL('../.alipay-sandbox.json',import.meta.url));
export function loadSandbox() {
  const config=JSON.parse(readFileSync(configPath,'utf8'));
  const app=config.appIds?.[0],sellerId=config.sandboxAccounts?.partner?.userId;
  if(!app?.appId||!app.appPrivatePkcsKey||!app.alipayPublicKey||!sellerId) throw Error('Incomplete official sandbox configuration');
  const gateway=new AlipaySdk({appId:app.appId,privateKey:app.appPrivatePkcsKey,
    alipayPublicKey:app.alipayPublicKey,keyType:'PKCS1',signType:'RSA2',camelcase:false,gateway:gatewayUrl});
  return {gateway,appId:app.appId,sellerId};
}
