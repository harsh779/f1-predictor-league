const L=require('./lib');(async()=>{const f=L.fresh('b');const st={cal:L.cal(2027,-5,{noApi:true}),results:{1:L.named('COMPLETELY DIFFERENT Grand Prix')}};const m=await L.mock(4311,st);const a=await L.app(4312,4311,f);const db=L.createClient({url:'file:'+f});
await db.execute("INSERT INTO f1_drivers(name,auth_id,is_admin,has_participated) VALUES('Admin','adm',1,1),('Bob','bob',0,1)");
const k=Object.keys(L.pick);for(const u of['Admin','Bob'])await db.execute({sql:`INSERT INTO f1_predictions_v4(user_name,prediction_round,${k}) VALUES(?,'R1',${k.map(()=>'?')})`,args:[u,...Object.values(L.pick)]});
console.log('B1 finalize, calendar says "Test 1 Grand Prix", archive holds other GP:',(await L.call(4312,'POST','/api/finalize','adm',{})).j);
console.log('B2 history (also shows R1 joiner penalty on brand new league):',JSON.stringify((await db.execute('select round,race_name,user_name,score from f1_round_history')).rows));
await db.execute("UPDATE f1_round_history SET prediction='{\"backfill\":true}',score=-23 WHERE user_name='Bob' AND round='R1'");
await L.call(4312,'POST','/api/rescore','adm',{round:'R1'});await L.sleep(1500);
console.log('D rescore of backfilled -23 row becomes:',JSON.stringify((await db.execute("select score from f1_round_history where user_name='Bob' and round='R1'")).rows));
console.log('L season pick junk accepted?',(await L.call(4312,'POST','/api/season-picks','bob',{season_driver:'x',season_constructor:'y'})).j,'(locked here)');
a.kill();m.close();process.exit()})()
