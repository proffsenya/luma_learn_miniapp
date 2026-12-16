import { existsSync, mkdirSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve('data/postgres');
const data = join(root,'cluster');
const socket = join(root,'socket');
const port = 55439;
const app = '/Applications/Postgres.app/Contents/Versions/latest/bin';
const bin = process.env.PG_BIN || (existsSync(app) ? app : '');
const command = (name,...args) => execFileSync(join(bin,name),args,{stdio:'pipe',env:{...process.env,LC_ALL:'C'}});
const admin = {host:socket,port,user:userInfo().username,database:'postgres',ssl:false};
export async function localPostgres() {
  mkdirSync(socket,{recursive:true,mode:0o700});
  chmodSync(root,0o700);
  chmodSync(socket,0o700);
  if (!existsSync(join(data,'PG_VERSION'))) {
    command('initdb','-D',data,'--encoding=UTF8','--locale=C','--auth-local=trust','--auth-host=reject','-U',admin.user);
  }
  try { command('pg_ctl','-D',data,'status'); }
  catch {
    // Resolve relative to PGDATA. Paths to the project can contain spaces.
    command('pg_ctl','-D',data,'-l',join(root,'server.log'),'-o',
      `-p ${port} -k ../socket -c listen_addresses= -c unix_socket_permissions=0700`,'-w','start');
  }
  const db = new pg.Client(admin);
  await db.connect();
  try {
    if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname='luma_app'")).rowCount)
      await db.query('CREATE ROLE luma_app LOGIN');
    if (!(await db.query("SELECT 1 FROM pg_database WHERE datname='luma'")).rowCount)
      await db.query('CREATE DATABASE luma OWNER luma_app');
  } finally { await db.end(); }
  return {...admin,user:'luma_app',database:'luma'};
}

export async function connection(local) {
  const url = local ? process.env.LOCAL_DATABASE_URL : process.env.DATABASE_URL;
  if (url) return {connectionString:url};
  if (local) return localPostgres();
  throw new Error('Укажи DATABASE_URL для PostgreSQL.');
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--stop')) command('pg_ctl','-D',data,'-w','stop');
  else { await localPostgres(); console.log('PostgreSQL · Luma'); }
}
