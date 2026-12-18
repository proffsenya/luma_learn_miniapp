const dayMs=86400000;

// UTC calendar days across all accounts. Only aggregate counts leave the server.
export async function analytics(db,now=Date.now()) {
  const today=new Date(now).toISOString().slice(0,10);
  const days=await db.all(`SELECT v.day::text AS day, count(*) AS active,
      count(*) FILTER (WHERE n.first_day=v.day) AS registrations,
      count(*) FILTER (WHERE n.first_day IS NULL OR n.first_day<v.day) AS returning
    FROM app_visits v JOIN notification_settings n USING(user_id)
    WHERE v.day BETWEEN $1::date-29 AND $1::date AND v.user_id ~ '^[1-9][0-9]*$'
    GROUP BY v.day ORDER BY v.day`,today);
  // Only include cohorts whose entire return day has elapsed.
  const cohorts=await db.all(`SELECT n.first_day::text AS day, count(*) AS users,
      count(d1.user_id) AS d1,count(d7.user_id) AS d7
    FROM notification_settings n
    LEFT JOIN app_visits d1 ON d1.user_id=n.user_id AND d1.day=n.first_day+1
    LEFT JOIN app_visits d7 ON d7.user_id=n.user_id AND d7.day=n.first_day+7
    WHERE n.first_day BETWEEN $1::date-36 AND $1::date AND n.user_id ~ '^[1-9][0-9]*$'
    GROUP BY n.first_day`,today);
  const {since}=await db.one('SELECT min(day)::text AS since FROM app_visits');
  const daily=Array.from({length:30},(_,i)=>{
    const day=new Date(now-(29-i)*dayMs).toISOString().slice(0,10);
    return {day,tracked:Boolean(since && day>=since),active:0,registrations:0,returning:0,
      ...days.find(row=>row.day===day)};
  });
  const reports={};
  for(const period of [7,30]) {
    const start=daily.at(-period).day;
    const retention=[1,7].map(offset=>{
      const earliest=new Date(Date.parse(start)-offset*dayMs).toISOString().slice(0,10);
      const eligible=cohorts.filter(row=>row.day>=earliest && row.day<daily.at(-1-offset).day);
      return {offset,eligible:eligible.reduce((n,row)=>n+row.users,0),
        returned:eligible.reduce((n,row)=>n+row['d'+offset],0)};
    });
    const modes=await db.all(`SELECT coalesce(mode,kind) AS mode,count(*) AS starts,
      count(*) FILTER (WHERE done=1) AS completed,count(DISTINCT user_id) AS users
      FROM game_runs WHERE started BETWEEN $1 AND $2 AND user_id ~ '^[1-9][0-9]*$'
      GROUP BY coalesce(mode,kind) ORDER BY starts DESC,mode`,Date.parse(start),now);
    reports[period]={retention,modes};
  }
  return {daily,reports};
}
