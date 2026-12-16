const hour=3600000;
const retention=30*24*hour;
const labels={
  telegram:'Неверная или просроченная подпись Telegram',
  owner:'Отказ в доступе к панели владельца',
  bridge:'Отказ в доступе синхронизатору Holst',
  code:'Неудачное подтверждение кода Holst',
  denied:'Запрещённый запрос',
  limit:'Превышен лимит запросов',
  size:'Превышен размер запроса'
};

function classify(path,status,hasTelegram){
  if(status===401 && path.startsWith('/api/holst/')) return 'bridge';
  if(status===401 && hasTelegram) return 'telegram';
  if(path.startsWith('/api/owner/') && [401,403].includes(status)) return 'owner';
  if(path==='/api/personal-holst/confirm' && status===400) return 'code';
  if(status===403) return 'denied';
  if(status===429) return 'limit';
  if(status===413 && path!=='/api/personal-holst/sync') return 'size';
}

// Only fixed categories are persisted. Never store request bodies, headers,
// URLs, IP addresses or unverified identifiers.
export function securityLog(db){
  let nextCleanup=0;
  async function cleanup(now){
    if(now<nextCleanup) return;
    nextCleanup=now+hour;
    await db.run('DELETE FROM security_events WHERE last_seen<$1',now-retention);
  }
  return {
    async record(path,status,hasTelegram){
      const kind=classify(path,status,hasTelegram);
      if(!kind) return;
      const now=Date.now();
      await cleanup(now);
      await db.run(`INSERT INTO security_events(bucket,kind,last_seen) VALUES($1,$2,$3)
        ON CONFLICT(bucket,kind) DO UPDATE SET attempts=security_events.attempts+1,
        last_seen=greatest(security_events.last_seen,excluded.last_seen)`,Math.floor(now/hour),kind,now);
    },
    async list(){
      const now=Date.now();
      await cleanup(now);
      const rows=await db.all(`SELECT kind,last_seen,attempts FROM security_events
        WHERE last_seen>=$1 ORDER BY last_seen DESC LIMIT 50`,now-retention);
      return rows.map(r=>({label:labels[r.kind],time:r.last_seen,count:r.attempts}));
    }
  };
}
