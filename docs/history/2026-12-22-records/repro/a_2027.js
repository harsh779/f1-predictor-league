const L=require('./lib');(async()=>{const f=L.fresh('a');const st={cal:L.cal(2027,72)};const m=await L.mock(4301,st);let a=await L.app(4302,4301,f);const db=L.createClient({url:'file:'+f});
await db.execute("INSERT INTO f1_drivers(name,auth_id,is_admin,has_participated,total_score) VALUES('Admin','adm',1,1,-300),('Bob','bob',0,1,-200)");
for(const u of['Admin','Bob'])await db.execute({sql:"INSERT INTO f1_round_history(round,race_name,user_name,prediction,score) VALUES('R1','Australian Grand Prix',?,'{}',-20)",args:[u]});
console.log('A1 2027 R1 submit:',(await L.call(4302,'POST','/predict','bob',L.pick)).j);
console.log('A2 rows before finalize:',(await db.execute('select user_name,prediction_round from f1_predictions_v4')).rows.length,'| Picks tab (admin):',JSON.stringify((await L.call(4302,'GET','/api/predictions','adm')).j));
a.kill();await L.sleep(300);st.cal=L.cal(2027,-5);st.results={1:L.named('Test 1 Grand Prix')};a=await L.app(4302,4301,f);
console.log('A3 finalize 2027 R1:',(await L.call(4302,'POST','/api/finalize','adm',{})).j);
console.log('A4 rows after finalize:',(await db.execute('select * from f1_predictions_v4')).rows.length,'| totals:',JSON.stringify((await L.call(4302,'GET','/api/season-leaderboard')).j.map(x=>[x.name,x.total_score])));
a.kill();m.close();process.exit()})()
