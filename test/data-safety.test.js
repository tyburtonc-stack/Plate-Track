// Data safety: bad signal, two devices on one account, big accounts, restores and failed uploads.
// Runs against a stand-in Supabase that keeps state and, like the real one, returns 1000 rows at most.
const {test}=require('node:test');const assert=require('node:assert/strict');const {openApp}=require('./helpers');
const USER={id:'u1',email:'d@example.com'};const SESSION=JSON.stringify({access_token:'at',refresh_token:'rt',expires_at:4102444800,user:USER});
const row=(id,amount)=>({id,user_id:'u1',date:'2026-10-01',company:'BCA',income_type:'Delivery',amount,job_ref:'J'+id,start_time:'',end_time:'',miles:null,registration:'',start_postcode:'',end_postcode:'',description:''});
const item=(id,amount)=>({id,date:'2026-10-01',company:'BCA',incomeType:'Delivery',amount:String(amount),jobRef:'J'+id,startTime:'',endTime:'',miles:'',registration:'',startPostcode:'',endPostcode:'',description:''});
function srv(){const s={db:{income:[],expenses:[]},meta:null,posts:0,failUpload:false,refresh:200,failDel:false};
 s.route=r=>{const q=r.request(),u=new URL(q.url()),m=u.pathname.match(/rest\/v1\/(income|expenses)$/),ok=(b,st=200)=>r.fulfill({status:st,contentType:'application/json',body:JSON.stringify(b)});
 if(m){const t=m[1];if(q.method()==='GET'){const rg=(q.headers()['range']||'').match(/(\d+)-(\d+)/);const o=+(u.searchParams.get('offset')||(rg?rg[1]:0)),l=Math.min(1000,+(u.searchParams.get('limit')||1000));return ok(s.db[t].slice(o,o+l));}
  if(q.method()==='POST'){s.posts++;JSON.parse(q.postData()).forEach(w=>{const i=s.db[t].findIndex(x=>x.id===w.id);if(i>=0)s.db[t][i]=w;else s.db[t].push(w)});return ok([],201);}
  if(q.method()==='DELETE'){if(s.failDel)return ok({},500);const id=u.searchParams.get('id');const ids=id.startsWith('in.')?id.slice(4,-1).split(','):[id.slice(3)];s.db[t]=s.db[t].filter(x=>!ids.includes(x.id));return ok([],200);}
  return ok([]);}
 if(u.pathname==='/rest/v1/users'){if(q.method()==='GET')return ok([{name:'T',companies:[],income_types:[],job_meta:s.meta}]);if(q.method()==='PATCH'){const b=JSON.parse(q.postData());if(b.job_meta)s.meta=b.job_meta;}return ok([]);}
 if(u.pathname.includes('/storage/')&&q.method()==='POST')return s.failUpload?ok({},500):ok({Key:'x'});
 if(u.pathname.includes('/auth/v1/token'))return ok(s.refresh===200?JSON.parse(SESSION):{msg:'down'},s.refresh);
 return ok([]);};return s;}
const start=async(s,items=[],exp=[])=>{const a=await openApp({income:items,expenses:exp},{route:s.route,storage:{pt_sess:SESSION}});await a.page.waitForFunction(()=>localStorage.getItem('pt_sync_base')!==null,null,{timeout:8000});await a.page.waitForTimeout(600);return a;};
const T=(n,f)=>test(n,{timeout:25000},f);
T('over 1000 rows',async()=>{const s=srv();const N=1200;const items=[];for(let i=0;i<N;i++){s.db.income.push(row(String(i),10));items.push(item(String(i),10));}
 const {page,close}=await start(s,items);await page.evaluate(()=>new Promise(r=>supaPullAll(r)));await page.evaluate(()=>new Promise(r=>supaPullAll(r)));const n=await page.evaluate(()=>DB.income.length);await close();assert.equal(n,N);});
T('stale phone does not undo other phone',async()=>{const s=srv();s.db.income.push(row('1',80),row('2',50));const {page,close}=await start(s,[item('1',80),item('2',50)]);
 s.db.income=[row('1',95)];s.meta={jobs:{J1:{legs:[{reg:'NEW'}]}},notes:[]};
 await page.evaluate(()=>{DB.expenses.unshift({id:'9',date:'2026-10-02',category:'Other',amount:'10'});saveDB();});await page.waitForTimeout(3200);
 const r=s.db.income.map(x=>x.id+'='+x.amount).join(),m=JSON.stringify(s.meta);await close();assert.equal(r,'1=95');assert.match(m,/NEW/);});
T('signing in keeps this phone\'s legs and notes',async()=>{const s=srv();s.db.income.push(row('1',80));s.meta={jobs:{J1:{status:'complete'}},notes:[]};
 const a=await openApp({income:[item('1',80),item('2',5)],expenses:[],jobs:{J2:{legs:[{reg:'MINE'}]}},notes:[{id:'n',text:'hi'}]},{route:s.route,storage:{pt_sess:SESSION}});await a.page.waitForTimeout(2500);const j=await a.page.evaluate(()=>JSON.stringify([DB.jobs,DB.notes]));await a.close();assert.match(j,/MINE/);assert.match(j,/hi/);assert.match(j,/complete/);});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
T('failed receipt upload keeps photo, no endless push loop',async()=>{const s=srv();s.failUpload=true;const {page,close}=await start(s,[item('1',5)]);
 await page.evaluate(()=>{openSheet('expense','');document.getElementById('f_cat').value='Other';document.getElementById('f3').value='12';});
 await page.route('**/platetrack-ai**',r=>r.fulfill({status:500,body:'{}'}));
 await page.setInputFiles('#f_img',{name:'a.png',mimeType:'image/png',buffer:PNG});await page.waitForTimeout(200);await page.evaluate(()=>doSave());await page.waitForTimeout(3500);
 const img=await page.evaluate(()=>DB.expenses[0]&&DB.expenses[0].receiptImage);const p0=s.posts;await page.waitForTimeout(5000);const p1=s.posts;await close();assert.ok(img,'photo lost');assert.ok(p1-p0<=2,'loop '+(p1-p0));});
T('missing local receipt loop',async()=>{const s=srv();s.failUpload=true;const {page,close}=await start(s,[item('1',5)],[{id:'5',date:'2026-10-01',category:'Other',amount:'3',receiptImage:'data:image/png;base64,'+PNG.toString('base64')}]);
 await page.waitForTimeout(3000);const p0=s.posts;await page.waitForTimeout(5000);const p1=s.posts;await close();assert.ok(p1-p0<=1,'pushes in 5s: '+(p1-p0));});
T('restore sticks',async()=>{const s=srv();s.db.income.push(row('1',80),row('2',50));const {page,close}=await start(s,[item('1',80),item('2',50)]);
 await page.evaluate(()=>{window.confirm=()=>true;});await page.setInputFiles('#impfile',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({income:[item('1',80)],expenses:[]}))});await page.waitForTimeout(3500);await page.reload();await page.waitForTimeout(1500);
 const n=await page.evaluate(()=>DB.income.length);await close();assert.equal(n,1);});
T('import remove with failed delete sticks',async()=>{const s=srv();s.db.income.push(row('1',80),row('2',50));const {page,close}=await start(s,[item('1',80),item('2',50)]);s.failDel=true;
 await page.evaluate(()=>{DB.imports=[{id:'b',at:new Date().toISOString(),label:'x',income:['2'],expenses:[]}];openImport();swipeConfirm=(m,y)=>y();impRemove('b');});await page.waitForTimeout(1500);s.failDel=false;await page.reload();await page.waitForTimeout(2000);
 const n=await page.evaluate(()=>DB.income.length);await close();assert.equal(n,1);assert.equal(s.db.income.length,1);});
T('server outage on refresh does not sign out',async()=>{const s=srv();const {page,close}=await start(s,[item('1',5)]);s.refresh=503;await page.evaluate(()=>new Promise(r=>supaRefreshToken(r)));const u=await page.evaluate(()=>!!SUPA_USER);await close();assert.ok(u);});
T('negative amounts rejected; refs trimmed',async()=>{const {page,close}=await openApp({income:[],expenses:[]});await page.evaluate(()=>{openSheet('income','');document.getElementById('f3').value='-50';doSave();});const n=await page.evaluate(()=>DB.income.length);
 await page.evaluate(()=>{openSheet('income','');document.getElementById('f3').value='50';document.getElementById('f4').value=' J-1 ';doSave();});const r=await page.evaluate(()=>DB.income[0].jobRef);await close();assert.equal(n,0);assert.equal(r,'J-1');});
T('ids increase',async()=>{const {page,close}=await openApp({income:[],expenses:[]});const ok=await page.evaluate(()=>{const a=Array.from({length:50},newid);return a.every((x,i)=>!i||x>a[i-1]);});await close();assert.ok(ok);});
T('v2 add pay on old job uses job date',async()=>{const {page,close}=await openApp({income:[item('1',80)],expenses:[]});const u=page.url().replace(/Plate-Track\/.*/,'Plate-Track/v2/');await page.goto(u);await page.waitForFunction(()=>window.V2);await page.evaluate(()=>{openJobDetail('J1','1');document.querySelector('#v2JobPage [data-act=inc]').click();});const d=await page.inputValue('#f1');await close();assert.equal(d,'2026-10-01');});

T('job details edited on two phones are merged job by job',async()=>{const s=srv();s.db.income.push(row('1',80));s.meta={jobs:{J1:{status:'active'},J2:{note:'old'},J3:{note:'x'}},notes:[{id:'a',text:'A'},{id:'b',text:'B'}]};
 const {page,close}=await start(s,[item('1',80)]);await page.waitForFunction(()=>DB.jobs.J3);
 // the other phone: completes J1, deletes J3 and note b, adds note c (keys reordered, as jsonb does)
 s.meta={notes:[{text:'C',id:'c'},{text:'A',id:'a'}],jobs:{J2:{note:'old'},J1:{status:'complete'}}};
 await page.evaluate(()=>{DB.jobs.J2.note='mine';DB.notes.unshift({id:'d',text:'D'});saveDB();});await page.waitForTimeout(3000);
 const local=await page.evaluate(()=>({jobs:DB.jobs,notes:DB.notes.map(n=>n.id)}));await close();
 const want={J1:{status:'complete'},J2:{note:'mine'}};assert.deepEqual(local.jobs,want);assert.deepEqual(s.meta.jobs,want);assert.deepEqual(local.notes,['d','c','a']);assert.deepEqual(s.meta.notes.map(n=>n.id),['d','c','a']);});
T('coming back to the app brings in changes from other devices',async()=>{const s=srv();s.db.income.push(row('1',80));const {page,close}=await start(s,[item('1',80)]);s.db.income.push(row('2',30));
 await page.evaluate(()=>{window._lastPull=0;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(800);const n=await page.evaluate(()=>DB.income.length);await close();assert.equal(n,2);});
T('a receipt that failed to upload goes up on a later sync',async()=>{const s=srv();s.failUpload=true;const {page,close}=await start(s,[item('1',5)],[{id:'5',date:'2026-10-01',category:'Other',amount:'3',receiptImage:'data:image/png;base64,'+PNG.toString('base64')}]);
 s.failUpload=false;await page.evaluate(()=>new Promise(r=>supaPushAll(r)));await page.waitForTimeout(3000);const img=await page.evaluate(()=>DB.expenses[0].receiptImage);await close();assert.equal(img,'supabase:u1/5.jpg');assert.equal(s.db.expenses[0].receipt_image,'supabase:u1/5.jpg');});
T('an entry deleted while signed out stays deleted after signing back in',async()=>{const s=srv();s.db.income.push(row('1',80),row('2',50));const {page,close}=await start(s,[item('1',80),item('2',50)]);
 await page.evaluate(()=>{supaSignOut();doSwipeDelete('income','2');});await page.evaluate(x=>localStorage.setItem('pt_sess',x),SESSION);await page.reload();await page.waitForTimeout(2000);
 const n=await page.evaluate(()=>DB.income.length);await close();assert.equal(n,1);assert.equal(s.db.income.length,1);});
T('the sign-in box does not open over a form',async()=>{const {page,close}=await openApp({income:[],expenses:[]});await page.evaluate(()=>openSheet('income',''));await page.waitForTimeout(1900);const d=await page.evaluate(()=>document.getElementById('auth-modal').style.display);await close();assert.notEqual(d,'flex');});
T('a phone photo of a payslip is kept',async()=>{const {page,errors,close}=await openApp({income:[],expenses:[]});
 const b64=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=3000;c.height=4000;const x=c.getContext('2d');for(let i=0;i<40000;i++){x.fillStyle='hsl('+Math.random()*360+',80%,50%)';x.fillRect(Math.random()*3000,Math.random()*4000,30,30);}return c.toDataURL('image/jpeg',.98).split(',')[1];});
 await page.setInputFiles('#payslipfile',{name:'p.jpg',mimeType:'image/jpeg',buffer:Buffer.from(b64,'base64')});await page.waitForTimeout(2500);
 const kept=await page.evaluate(()=>JSON.parse(localStorage.getItem('pt_payslips')||'[]').map(p=>p.image.length));await close();assert.equal(kept.length,1);assert.ok(kept[0]<1500000,'size '+kept[0]);assert.deepEqual(errors,[]);});

T('a note added with no signal is uploaded when the signal returns',async()=>{const s=srv();s.db.income.push(row('1',80));const {page,close}=await start(s,[item('1',80)]);
 await page.context().setOffline(true);await page.unrouteAll();await page.evaluate(()=>{addNote('keys');});await page.waitForTimeout(2600);
 assert.equal(await page.evaluate(()=>localStorage.getItem('pt_sync_failed')),'1');
 await page.route('https://sedrloixvoqbhbywrrvr.supabase.co/**',s.route);await page.context().setOffline(false);await page.waitForTimeout(1500);
 const f=await page.evaluate(()=>localStorage.getItem('pt_sync_failed'));await close();assert.equal(s.meta.notes[0].text,'keys');assert.equal(f,null);});
