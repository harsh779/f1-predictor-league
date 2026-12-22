const L=require('./lib');const jwtTok=null;(async()=>{const f=L.fresh('e');const st={cal:L.cal(2027,72)};const m=await L.mock(4331,st);let a=await L.app(4332,4331,f);const db=L.createClient({url:'file:'+f});const N=300;
await db.batch([{sql:"INSERT INTO f1_drivers(name,auth_id,is_admin) VALUES('Admin','adm',1)",args:[]},...Array.from({length:N},(_,i)=>({sql:'INSERT INTO f1_drivers(name,auth_id) VALUES(?,?)',args:['Player '+i,'u'+i]}))],'write');
const jwt=require('module').createRequire(process.env.REPO+'/server.js')('jsonwebtoken');
const sub=async i=>{try{const r=await fetch('http://localhost:4332/predict',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':'10.0.'+(i>>8)+'.'+(i&255),authorization:'Bearer '+jwt.sign({auth_id:'u'+i},'t')},body:JSON.stringify(L.pick)});return r.status}catch(e){return e.message}};
let t=Date.now();const res=await Promise.all(Array.from({length:N},(_,i)=>sub(i)));const c={};res.forEach(x=>c[x]=(c[x]||0)+1);console.log(`${N} simultaneous submits:`,c,`${Date.now()-t}ms, rows saved`,(await db.execute('select count(*) c from f1_predictions_v4')).rows[0].c);
console.log('log:',[...new Set(a.log.split('\n').filter(l=>/err|busy|lock/i.test(l)))].slice(0,3));
console.log('non-admin admin routes:',(await L.call(4332,'GET','/api/admin/users','u1')).s,(await L.call(4332,'POST','/api/finalize','u1',{})).s,(await L.call(4332,'POST','/api/rescore','u1',{round:'R1'})).s,'| peek at picks before lock:',(await L.call(4332,'GET','/api/predictions','u1')).s);
a.kill();await L.sleep(300);st.cal=L.cal(2027,-5);st.results={1:L.named('Test 1 Grand Prix')};a=await L.app(4332,4331,f);
t=Date.now();const [x,y]=await Promise.all([L.call(4332,'POST','/api/finalize','adm',{}),L.call(4332,'POST','/api/finalize','adm',{})]);console.log('double finalize:',x.j,y.j,`${Date.now()-t}ms local disk`);
const h=(await db.execute("select count(*) c from f1_round_history where round='R1'")).rows[0].c;console.log('history rows R1',h);
console.log('leaderboard bytes',JSON.stringify((await L.call(4332,'GET','/api/season-leaderboard')).j).length,'| round-scores bytes for 1 round',JSON.stringify((await L.call(4332,'GET','/api/round-scores','u1')).j).length);
a.kill();m.close();process.exit()})()
