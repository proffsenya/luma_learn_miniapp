import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {after} from 'node:test';
import {localPostgres} from '../scripts/local-postgres.mjs';
import {createApp as application} from '../server/index.mjs';

const options=process.env.TEST_DATABASE_URL ? {connectionString:process.env.TEST_DATABASE_URL} : await localPostgres();
const admin=new pg.Client(options);
await admin.connect();
const schemas=[];
after(async()=>{
  try {
    for (const schema of schemas) await admin.query('DROP SCHEMA '+schema+' CASCADE');
  } finally { await admin.end(); }
});
export async function isolated() {
  const schema='luma_test_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);
  schemas.push(schema);
  return {...options,options:'-c search_path='+schema};
}
export async function createApp(config) {
  return application({...config,postgres:config.postgres??await isolated()});
}
export async function until(check) {
  for (let i=0;i<250;i++) {
    if (await check()) return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw new Error('Операция не завершилась вовремя');
}
