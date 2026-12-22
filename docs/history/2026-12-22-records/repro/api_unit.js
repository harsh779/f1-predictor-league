const A=process.env.API;const {deepMerge}=require(A+'/src/f1timing/merge');const st=require(A+'/src/f1timing/state');
console.log('F stints snapshot [SOFT] + delta {0:{TotalLaps:5}} =>',JSON.stringify(deepMerge({Stints:[{Compound:'SOFT',New:'true',TotalLaps:4}]},{Stints:{0:{TotalLaps:5}}})));
console.log('F sectors [28.1,33.2,25.0] + delta {1:{Value:32.9}} =>',JSON.stringify(deepMerge({Sectors:[{Value:'28.1'},{Value:'33.2'},{Value:'25.0'}]},{Sectors:{1:{Value:'32.9'}}})));
clearTimeout(st._persistTimer);const snap={Messages:[{Message:'GREEN'},{Message:'YELLOW'}]};for(let i=0;i<3;i++)st.applyUpdate('RaceControlMessages',snap);console.log('G race control: 2 real messages, snapshot received 3x (2 reconnects) =>',st.raceControl.Messages.length);
clearTimeout(st._persistTimer);
(async()=>{const cs=require(A+'/src/data/calendarService');const slugs=Array.from({length:22},(_,i)=>'race-'+(i+1));let fail=null;
global.fetch=async u=>{u=String(u);if(u.endsWith('/racing/2026'))return{ok:true,text:async()=>slugs.map(s=>`/en/racing/2026/${s}`).join(' ')};if(u.includes('Index.json'))return{ok:false,status:401};const n=+u.split('race-')[1];if(n===fail)return{ok:false,status:503};const d=new Date(Date.UTC(2026,2,1+n*7)).toISOString();return{ok:true,text:async()=>`<script type="application/ld+json">${JSON.stringify({name:'x',subEvent:[{name:`Race - GP${n} Grand Prix`,startDate:d}]})}</script>`}};
const show=c=>c.slice(0,6).map(r=>r.round+'='+r.name.split(' ')[0]).join(' ')+` ... total ${c.length}`;
console.log('C all pages ok :',show(await cs.refresh()));fail=3;console.log('C page 3 503s :',show(await cs.refresh()));process.exit()})();
