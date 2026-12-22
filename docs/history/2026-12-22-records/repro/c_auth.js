const L=require('./lib');(async()=>{const f=L.fresh('c');const st={cal:L.cal(2027,72)};const m=await L.mock(4321,st);const go=async(g)=>{const a=await L.app(4322,4321,f,{GUSER:JSON.stringify(g)},['-r',__dirname+'/stub.js']);const r=await L.call(4322,'GET','/auth/google');const state=new URL(r.loc).searchParams.get('state');const c=await L.call(4322,'GET','/auth/google/callback?code=x&state='+encodeURIComponent(state));return{a,loc:c.loc}};
let x=await go({id:'1',name:'Bob Old',email:'b@x.test'});const db=L.createClient({url:'file:'+f});
await L.call(4322,'POST','/predict','google_1',L.pick);await db.execute("INSERT INTO f1_round_history(round,race_name,user_name,prediction,score) VALUES('R9','Z','Bob Old','{}',-20)");x.a.kill();await L.sleep(200);
x=await go({id:'1',name:'Bob New',email:'b@x.test'});
console.log('I player renamed in Google. my-prediction now:',(await L.call(4322,'GET','/api/my-prediction','google_1')).j,'| history still under:',(await db.execute('select distinct user_name from f1_round_history')).rows.map(r=>r.user_name));
await db.execute("INSERT INTO f1_drivers(name,auth_id,is_admin,total_score) VALUES('Imported Player',NULL,1,50)");x.a.kill();await L.sleep(200);
x=await go({id:'999',name:'Imported Player',email:'stranger@evil.test'});
console.log('J stranger with same display name gets account:',JSON.stringify((await db.execute("select name,auth_id,auth_email,is_admin,total_score from f1_drivers where name='Imported Player'")).rows));
console.log('L junk season pick:',(await L.call(4322,'POST','/api/season-picks','google_999',{season_driver:'<b>x</b>',season_constructor:'nonsense'})).j);
st.down=true;x.a.kill();const f2=L.fresh('c2');const a=await L.app(4323,4321,f2);const db2=L.createClient({url:'file:'+f2});await db2.execute("INSERT INTO f1_drivers(name,auth_id) VALUES('Bob','bob')");
const r=await L.call(4323,'POST','/predict','bob',L.pick);console.log('P predict when F1 API down, no cache:',r.s,r.ct);const n=await L.call(4323,'GET','/api/next-race');console.log('  next-race:',n.s,n.ct);
a.kill();m.close();process.exit()})()
