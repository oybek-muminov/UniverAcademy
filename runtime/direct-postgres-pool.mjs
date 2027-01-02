// Opt in only for a pool of dedicated node-postgres sessions (e.g. local
// PostgreSQL). Never use with transaction pooling or shared proxy bindings.
// Names belong to a physical client; no arguments or results are retained.
const sessions=new WeakMap();
export function directPostgresPool(pool){
  return {async connect(){
    const client=await pool.connect();
    let names=sessions.get(client);
    if(!names){names=new Map();sessions.set(client,names);}
    return {
      release:discard=>client.release(discard),
      query(statement,values){
        if(typeof statement!=='object'||statement.name||!statement.values?.length)
          return client.query(statement,values);
        // Only fixed, parameterized application SQL. Bound growth on long-lived sessions.
        const sql=statement.text;
        let name=names.get(sql);
        if(!name){
          if(names.size>=128)return client.query(statement);
          name='ua_direct_'+names.size;
          names.set(sql,name);
        }
        return client.query({...statement,name});
      },
    };
  }};
}
