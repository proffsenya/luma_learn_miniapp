import pg from 'pg';
import {readFile} from 'node:fs/promises';

const schema = await readFile(new URL('./schema.sql',import.meta.url),'utf8');

function queries(client) {
  return {
    query: (text,...args) => client.query(text,args),
    async one(text,...args) { return (await client.query(text,args)).rows[0]; },
    async all(text,...args) { return (await client.query(text,args)).rows; },
    async run(text,...args) { return (await client.query(text,args)).rowCount; },
  };
}

export async function database(config) {
  const pool = new pg.Pool({...config, max:8, connectionTimeoutMillis:10000,
    types:{getTypeParser(oid,format) {
      if (oid===20 && format!=='binary') return value => {
        const n = Number(value);
        if (!Number.isSafeInteger(n)) throw new RangeError('BIGINT exceeds JS precision');
        return n;
      };
      return pg.types.getTypeParser(oid,format);
    }}
  });
  pool.on('error',err=>console.error('PostgreSQL',err.code));
  async function transaction(user,work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize changes to one learner's XP, SRS and import history.
      if (user!=null) await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user]);
      const result = await work(queries(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(()=>{});
      throw error;
    } finally { client.release(); }
  }
  try {
    await transaction(null,async tx=>{
      await tx.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':luma-schema'))");
      await tx.query(schema);
    });
  } catch (error) { await pool.end(); throw error; }
  return {...queries(pool), transaction, close:()=>pool.end()};
}
