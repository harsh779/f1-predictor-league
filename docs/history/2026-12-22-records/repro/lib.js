const http=require('http'),{spawn}=require('child_process'),fs=require('fs'),path=require('path');
const REPO=process.env.REPO,S=process.env.S,req=require('module').createRequire(REPO+'/server.js');
const jwt=req('jsonwebtoken'),{createClient}=req('@libsql/client');
const R=f=>JSON.parse(fs.readFileSync(REPO+'/../f1-live-api/src/data/results/'+f));
const race=R('2026_R03_Race.json'),quali=R('2026_R03_Qualifying.json');
const H=3600e3;
function cal(year,firstOffsetH,o={}){return Array.from({length:22},(_,i)=>{const t=Date.now()+(firstOffsetH+i*168)*H;const iso=h=>new Date(t+h*H).toISOString();return{round:i+1,apiRound:o.noApi?undefined:i+1,name:(o.names||[])[i]||`Test ${i+1} Grand Prix`,hasSprint:false,country:'X',sessions:{fp1:iso(-50),fp2:iso(-46),fp3:iso(-27),qualifying:iso(-24),race:iso(0)}}})}
function mock(port,st){return new Promise(r=>{const s=http.createServer((q,w)=>{const u=q.url.split('?')[0];st.hits=(st.hits||0)+1;const j=(c,b)=>{w.writeHead(c,{'content-type':'application/json'});w.end(JSON.stringify(b))};
if(st.down)return j(503,{error:'down'});if(u==='/calendar')return j(200,st.cal);if(u.startsWith('/results/round/')){const n=u.split('/')[3];return st.results?.[n]?j(200,st.results[n]):j(404,{error:'none'})}
if(u==='/status')return j(200,st.status||{connected:true,session:{}});return j(200,[])}).listen(port,()=>r(s))})}
function app(port,api,db,env={},args=[]){const p=spawn('node',[...args,'server.js'],{cwd:REPO,env:{PATH:process.env.PATH,HOME:process.env.HOME,PORT:port,APP_URL:'http://localhost:'+port,F1_TIMING_API:'http://localhost:'+api,TURSO_DATABASE_URL:'file:'+db,JWT_SECRET:'t',...env}});p.log='';p.stdout.on('data',d=>p.log+=d);p.stderr.on('data',d=>p.log+=d);return new Promise(async r=>{for(let i=0;i<60;i++){await new Promise(x=>setTimeout(x,100));if(p.log.includes('🏁'))break}r(p)})}
const tok=a=>jwt.sign({auth_id:a},'t');
async function call(port,m,p,a,b){const r=await fetch(`http://localhost:${port}${p}`,{method:m,redirect:'manual',headers:{'content-type':'application/json',...(a?{authorization:'Bearer '+tok(a)}:{})},body:b?JSON.stringify(b):undefined});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{}return{s:r.status,j,t:t.slice(0,160),loc:r.headers.get('location'),ct:r.headers.get('content-type')}}
const pick={p1:'George Russell',p2:'Kimi Antonelli',p3:'Charles Leclerc',p10:'Pierre Gasly',p11:'Liam Lawson',p21:'Fernando Alonso',p22:'Lance Stroll',c1:'Mercedes',c2:'Ferrari',c5:'Haas',c6:'Racing Bulls',c11:'Aston Martin',w_race_loser:'Lando Norris'};
const fresh=n=>{const f=`${S}/t/${n}.db`;for(const x of['','-wal','-shm'])try{fs.unlinkSync(f+x)}catch{}return f};
const named=(m)=>[{...race,meta:{...race.meta,meeting:m}},{...quali,meta:{...quali.meta,meeting:m}}];
module.exports={cal,mock,app,call,pick,fresh,named,createClient,H,sleep:ms=>new Promise(r=>setTimeout(r,ms))};
