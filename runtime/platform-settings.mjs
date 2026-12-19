// Owner-set platform settings (supabase/migrations/platform-settings). No table or no row: null, the server's own default.
// q(text, values) returns rows; works for both the cabinet and the delivery login.
export async function readPlatformSettings(q){
  if(!(await q("SELECT to_regclass('ua_cabinet.platform_settings') IS NOT NULL AS ok"))[0]?.ok)return null;
  const values=new Map((await q('SELECT key,value FROM ua_cabinet.platform_settings')).map(r=>[r.key,r.value]));
  const gate=values.get('channel_gate'), minutes=values.get('default_test_minutes');
  const list=values.get('required_channels');
  const requiredChannels=Array.isArray(list)&&list.every(c=>c&&typeof c.username==='string'&&/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c.username)&&typeof c.title==='string')?list:null;
  return {requiredChannels,channelGate:typeof gate==='boolean'?gate:null,
    defaultTestMinutes:Number.isSafeInteger(minutes)&&minutes>=1&&minutes<=1440?minutes:null};
}
