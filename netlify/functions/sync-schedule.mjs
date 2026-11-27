import database from '../../lib/database.js';
import syncModule from '../../lib/auto-sync.js';
export default async()=>{
  const db=await database.openDatabase();
  try{await syncModule.createAutoSync({db}).dispatch(process.env.APP_ORIGIN || process.env.URL);}
  finally{await db.close();}
};
// 10:00 AM and 2:00 PM Asia/Kolkata (UTC+05:30), daily.
export const config={schedule:'30 4,8 * * *'};
