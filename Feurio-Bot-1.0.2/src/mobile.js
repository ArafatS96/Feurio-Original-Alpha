import { randomBytes, createHash } from 'node:crypto';
import { check, isId, UserError } from './common.js';
import { permissions,textChannel } from './discord/access.js';
const hash=x=>createHash('sha256').update(x).digest('hex');
const cookie='__Host-feurio';
const origin='https://feurio-control.onrender.com';
const choose=(x,list)=>{check(list.includes(x),'Invalid option.');return x};
function limit(s,max,min=1){check(typeof s==='string'&&s.trim().length>=min&&s.length<=max,'Expected '+min+'–'+max+' characters.');return s.trim()}
function id(x){check(typeof x==='string'&&isId(x),'Invalid Discord ID.');return x}
function msg(m,self){
 return {id:m.id,name:m.author?.global_name||m.author?.username||'Discord',mine:m.author?.id===self,
 bot:!!m.author?.bot,body:m.content||'',time:m.timestamp,edit:!!m.edited_timestamp,
 quote:m.referenced_message?.content?.slice(0,120),attachments:(m.attachments||[]).map(a=>({name:a.filename,url:a.url,image:a.content_type?.startsWith('image/')})),
 embeds:(m.embeds||[]).map(e=>({title:e.title,description:e.description,color:e.color,footer:e.footer?.text})),locked:!!m.components?.length}
}
export class Mobile {
 constructor(bot,owner){
  this.bot=bot;this.owner=id(owner);this.guild=bot.store.guild;this.clients=new Set();this.db=bot.store.db;
  this.db.exec('CREATE TABLE IF NOT EXISTS mobile_session(g TEXT PRIMARY KEY,owner TEXT, digest TEXT,expires INTEGER)');
  this.db.exec("CREATE TABLE IF NOT EXISTS mobile_jobs(g TEXT,owner TEXT,n TEXT PRIMARY KEY,due INTEGER, draft TEXT, status TEXT)");
  this.db.prepare("UPDATE mobile_jobs SET status='Check Discord' WHERE g=? AND status='Sending'").run(this.guild);
  this.session=this.db.prepare('SELECT digest,expires FROM mobile_session WHERE g=? AND owner=?').get(this.guild,owner)
 }
 endStreams(){
  for(const c of this.clients)if(!c.destroyed&&!c.writableEnded)c.end('event: revoked\ndata: {}\n\n');
  this.clients.clear()
 }
 revoke(){
  this.db.prepare("DELETE FROM mobile_jobs WHERE g=? AND owner=? AND status='Pending'").run(this.guild,this.owner);
  this.pin=null;this.session=null;this.db.prepare('DELETE FROM mobile_session WHERE g=?').run(this.guild);
  this.endStreams();this.adminUntil=0;
 }
 async admin(){
  if(this.adminUntil>Date.now())return true;
  if(this.checking)return this.checking;
  const profile=this.profileVersion||0;
  const base='/guilds/'+this.guild,api=this.bot.api;
  this.checking=(async()=>{
   const guild=await api.send('GET',base);
   let allowed=guild.owner_id===this.owner;
   if(!allowed){
    const [member,roles]=await Promise.all([api.send('GET',base+'/members/'+this.owner).catch(e=>{if(e.code===10007)return null;throw e}),api.send('GET',base+'/roles')]);
    allowed=member?.user?.id===this.owner&&roles.some(r=>(r.id===this.guild||member.roles.includes(r.id))&&(BigInt(r.permissions)&8n)!==0n)
   }
   if(profile!==(this.profileVersion||0))return false;
   if(!allowed){this.revoke();return false}
   this.adminUntil=Date.now()+60000;return true
  })().finally(()=>{this.checking=null});
  return this.checking
 }
 tick(now){
  if(this.working||now<(this.next??0))return;
  this.next=now+4000;
  const row=this.db.prepare("SELECT * FROM mobile_jobs WHERE g=? AND owner=? AND due<=? AND status='Pending' ORDER BY due LIMIT 1").get(this.guild,this.owner,now);
  if(!row)return;
  const set=status=>this.db.prepare('UPDATE mobile_jobs SET status=? WHERE n=?').run(status,row.n);
  if(now-row.due>3600000){set('Expired');return}
  this.working=(async()=>{
   if(!await this.admin())return;
   const claimed=this.db.prepare("UPDATE mobile_jobs SET status='Sending' WHERE n=? AND status='Pending'").run(row.n);
   if(!claimed.changes)return;
   try{await this.run('post',JSON.parse(row.draft));set('Sent')}catch{set('Check Discord')}
  })().catch(()=>console.warn('Could not check scheduled post.')).finally(()=>{this.working=null});
 }
 command(i){
  check(i.guild_id===this.guild&&i.member.user.id===this.owner&&(BigInt(i.member.permissions)&8n)!==0n,'Owner access only.');
  if(i.data.options?.[0]?.name==='revoke'){this.revoke();return 'Phone access revoked.'}
  check(i.data.options?.[0]?.name==='pair','Choose pair or revoke.');
  this.adminUntil=Date.now()+60000;
  const code=randomBytes(6).toString('hex').toUpperCase();
  this.pin={digest:hash(code),until:Date.now()+120000,tries:5};
  return 'Feurio Control • Enter this private code in your app within 2 minutes: **'+code+'**. Never share it. Pairing replaces the previous phone.'
 }
 event(t,d){
  if(t==='READY'){this.adminUntil=0;return}
  if((d.guild_id??d.id)!==this.guild)return;
  if((t==='GUILD_MEMBER_UPDATE'&&d.user?.id===this.owner)||['GUILD_ROLE_UPDATE','GUILD_ROLE_DELETE','GUILD_UPDATE','GUILD_CREATE','GUILD_MEMBER_REMOVE'].includes(t)&&
    (t!=='GUILD_MEMBER_REMOVE'||d.user?.id===this.owner)){
   this.profileVersion=(this.profileVersion||0)+1;this.adminUntil=0;
   if(t==='GUILD_MEMBER_REMOVE')return this.revoke();
   if(this.session||this.pin)void this.admin().catch(()=>{this.adminUntil=0})
  }
  if(['MESSAGE_CREATE','MESSAGE_UPDATE','MESSAGE_DELETE','MESSAGE_DELETE_BULK','CHANNEL_CREATE','CHANNEL_DELETE','CHANNEL_UPDATE'].includes(t))
   for(const c of this.clients)if(!c.writableNeedDrain)c.write('data: '+JSON.stringify({channel:d.channel_id||null})+'\n\n')
 }
 async http(req,res){
  const route=req.url.slice(8),b=this.bot;
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const json=(n,o)=>{res.writeHead(n,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
  const fail=(n,error)=>json(n,{error});
  try{
   if(req.headers.origin&&req.headers.origin!==origin)return fail(403,'Unexpected origin.');
   const stream=route==='events'&&req.method==='GET';
   if(!stream&&(req.method!=='POST'||req.headers['x-feurio']!=='1'||!req.headers['content-type']?.startsWith('application/json')))return fail(403,'Request denied.');
   const token=(req.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
   const valid=()=>token&&this.session&&this.session.expires>Date.now()&&hash(token)===this.session.digest;
   if(route!=='pair'&&!valid())return fail(401,'Pair this phone using /mobile pair.');
   if(stream){
    if(!await this.admin()||!valid())return fail(401,'Pair this phone again.');
    if(this.clients.size>=3)this.clients.values().next().value.end();
    res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});res.write(': ready\n\n');this.clients.add(res);
    const tick=setInterval(async()=>{
     try{
      if(!valid()||!await this.admin()||!valid()){if(!res.writableEnded)res.end('event: revoked\ndata: {}\n\n');return}
      if(!res.destroyed)res.write(': ping\n\n')
     }catch{if(!res.writableEnded)res.end()}
    },18000);
    res.on('close',()=>{clearInterval(tick);this.clients.delete(res)});return
   }
   let size=0,parts=[];
   for await(const part of req){size+=part.length;if(size>(route==='post'?11300000:16384))return fail(413,'Request too large.');parts.push(part)}
   const p=JSON.parse(Buffer.concat(parts).toString());
   check(p&&typeof p==='object','Invalid request.');
   if(route==='pair'){
    const pin=this.pin;
    if(!pin||pin.until<Date.now()||pin.tries--<=0||hash(String(p.code).toUpperCase())!==pin.digest)return fail(401,'Code expired or incorrect. Run /mobile pair for a new one.');
    if(!await this.admin()||this.pin!==pin||pin.until<=Date.now())return fail(401,'Pair this phone again.');
    this.pin=null;this.endStreams();
    const secret=randomBytes(32).toString('hex'),expires=Date.now()+7*86400000;
    this.db.prepare('INSERT OR REPLACE INTO mobile_session VALUES (?,?,?,?)').run(this.guild,this.owner,hash(secret),expires);
    this.session={digest:hash(secret),expires};res.setHeader('Set-Cookie',cookie+'='+secret+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=604800');
    return json(200,{ok:true})
   }
   if(!valid())return fail(401,'Pair this phone again.');
   if(route==='logout'){this.revoke();res.setHeader('Set-Cookie',cookie+'=; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=0');return json(200,{ok:true})}
   if(!await this.admin()||!valid())return fail(401,'Pair this phone again.');
   if(route==='state')return json(200,this.state());
   if(!b.gateway.online||!b.ready)return fail(503,'Discord is reconnecting. Try again shortly.');
   const result=await this.run(route,p,valid);
   if(!valid())return fail(401,'Pair this phone again.');
   if(!['channels','chat','rules','members'].includes(route))console.info('Mobile owner action:',route);
   json(200,result||{ok:true})
  }catch(e){
   if(e instanceof UserError)return fail(400,e.message);
   if(e.status===403)return fail(403,'Check Feurio’s permissions in this channel.');
   if(e.status===404)return fail(404,'Discord item no longer available.');
   if(e.status===429)return fail(429,'Discord rate limit. Please wait.');
   if(e instanceof SyntaxError||e.status===400)return fail(400,'Invalid request. Check your message and permissions.');
   if(!res.headersSent)fail(502,'Could not confirm. Check Discord before retrying.')
  }
 }
 state(){
  const b=this.bot,c=b.store.config();
  const tickets=this.db.prepare("SELECT id FROM tickets WHERE guild=? ORDER BY state='open' DESC,id DESC LIMIT 100").all(this.guild).map(({id})=>{
   const {channel,game,issue,platform,state,rev,claimed}=b.tickets.db.get(id);
   return {id,channel,game,issue,platform,state,rev,claimed}
  });
  const draws=this.db.prepare("SELECT id FROM giveaways WHERE guild=? ORDER BY status='active' DESC,deadline DESC LIMIT 50").all(this.guild).map(({id})=>{
   const {prize,count,total,status,deadline,channel,winners}=b.store.get(id);return {id,prize,count,total,status,deadline,channel,winners}
  });
  const jobs=this.db.prepare("SELECT * FROM mobile_jobs WHERE g=? AND owner=? ORDER BY status='Pending' DESC,due DESC LIMIT 100").all(this.guild,this.owner).map(({n,due,status,draft})=>{
   const p=JSON.parse(draft);return {n,due,status,channel:p.channel,text:(p.body||p.embed?.title||'').slice(0,100)}
  });
  return {jobs,server:b.welcome.server,online:b.ready&&b.gateway.online,members:b.presence.members,up:Math.round(process.uptime()),memory:Math.round(process.memoryUsage().rss/1048576),
   presence:c.presence,welcome:c.welcome,target:c.target,tickets,draws,open:b.tickets.db.count(),active:b.store.active().length,expires:this.session.expires}
 }
 async run(route,p,valid=()=>true){
  const b=this.bot,a=b.api,g=this.guild,base='/guilds/'+g, get=path=>a.send('GET',path);
  if(route==='channels'){
   const [all,roles,me]=await Promise.all([get(base+'/channels'),get(base+'/roles'),get(base+'/members/'+b.userId)]);
   const cats=new Map(all.filter(c=>c.type===4).map(c=>[c.id,c]));
   return all.filter(c=>[0,5].includes(c.type)&&c.guild_id===g).sort((x,y)=>(cats.get(x.parent_id)?.position??-1)-(cats.get(y.parent_id)?.position??-1)||x.position-y.position)
    .flatMap(c=>{const bits=permissions(c,roles,me);return bits&1024n?[{id:c.id,name:c.name,group:cats.get(c.parent_id)?.name||'Channels',send:!!(bits&2048n),history:!!(bits&65536n)}]:[]})
  }
  if(route==='rules')return (await get(base+'/auto-moderation/rules')).map(({name,enabled})=>({name,enabled}));
  if(route==='presence'){
   const message=b.presence.manage(choose(p.action,['pin','switch','remove','resume','add','interval','next']),{type:Number(p.type),text:String(p.text||''),slot:Number(p.slot),seconds:Number(p.seconds)});
   b.nextPanel=0;return {message}
  }
  if(route==='welcome'){
   const c=b.store.config(),style=choose(p.style,['clean','minimal','hype','custom']);
   check(typeof p.enabled==='boolean','Select a delivery setting.');c.welcome.enabled=p.enabled;
   const message=b.welcome.action({type:5,data:{values:[style],components:[{component:{custom_id:'template',value:p.text}}]}},style==='custom'?'welcome-save':'welcome-style',c);
   b.nextPanel=0;return {message}
  }
  if(route==='ticket'){
   const t=b.tickets.db.get(Number(p.ticket)),action=choose(p.action,['claim','release','reopen','confirm-close','confirm-resolve']);
   check(t&&t.channel&&t.rev===p.rev,'Refresh this ticket first.');
   const i={member:{user:{id:this.owner},permissions:'8'},message:{id:t.message},channel_id:t.channel,type:action.startsWith('confirm-')?5:3,
    data:{components:[{component:{custom_id:'reason',value:String(p.reason||'')}}]}};
   return {message:await b.tickets.queue(()=>b.tickets.update(i,action,t.id,String(p.rev)))}
  }
  if(route==='giveaway'){
   const action=choose(p.action,['start','end','cancel','reroll']);
   const args=action==='start'?{channel:id(p.channel),duration:limit(p.duration,12),prize:limit(p.prize,256),winners:Number(p.winners)}:{id:id(p.id)};
   return {message:await b.giveaways.command({id:randomBytes(10).toString('hex')},action,args)}
  }
  if(route==='cancelJob'){
   const r=this.db.prepare("DELETE FROM mobile_jobs WHERE g=? AND owner=? AND n=? AND status='Pending'").run(g,this.owner,String(p.n));
   check(r.changes,'Already processed. Check Discord.');return {message:'Scheduled post cancelled.'}
  }
  const channel=id(p.channel);const room=await textChannel(a,g,channel);
  const ticket=b.tickets.db.byChannel(channel);
  if(ticket)await b.tickets.scope(b.tickets.config,ticket);
  check(valid(),'Phone disconnected.');
  const path='/channels/'+channel+'/messages';
  if(route==='target'){b.store.change(c=>{c.target=channel});b.nextPanel=0;return {message:'Announcement channel saved.'}}
  if(route==='chat')return (await get(path+'?limit=50'+(p.before?'&before='+id(p.before):''))).reverse().map(m=>msg(m,b.userId));
  if(route==='post'){
   const payload={content:limit(p.body??'',2000,0)};
   if(p.reply)payload.message_reference={message_id:id(p.reply),channel_id:channel,fail_if_not_exists:true};
   if(p.embed)payload.embeds=[{title:limit(p.embed.title,256),description:limit(p.embed.description,4096),color:Number(choose(p.embed.color,[0xe4252c,0xff632e,0x42bc99,0x647cff])),...(p.embed.footer?{footer:{text:limit(p.embed.footer,512)}}:{})}];
   if(p.everyone===true){payload.allowed_mentions={parse:['everyone'],replied_user:false}}
   const files=[];
   if(p.file){
    const data=Buffer.from(p.file.data,'base64');check(data.length>0&&data.length<=8388608,'File must be 1 byte to 8 MB.');
    const filename=limit(p.file.name,150).replace(/[^a-zA-Z0-9_.-]/g,'_');
    files.push({filename,data:new Blob([data])})
   }
   check(payload.content||files.length||payload.embeds,'Write something first.');
   check(typeof p.nonce==='string'&&/^[a-f0-9]{20}$/.test(p.nonce),'Invalid message reference.');
   if(p.everyone===true){
    const [roles,me]=await Promise.all([get(base+'/roles'),get(base+'/members/'+b.userId)]);
    check(permissions(room,roles,me)&131072n,'Feurio cannot mention everyone in this channel.');
    check(valid(),'Phone disconnected.');
   }
   if(p.due){
    check(!p.file&&!p.reply&&!p.everyone,'Schedules support text and embeds without pings.');
    check(Number.isSafeInteger(p.due)&&p.due>Date.now()+5000&&p.due<Date.now()+31536000000,'Choose a future time within one year.');
    check(this.db.prepare("SELECT count(*) AS n FROM mobile_jobs WHERE g=? AND status='Pending'").get(g).n<50,'Maximum 50 pending posts.');
    const draft=JSON.stringify({channel,body:payload.content,embed:p.embed,nonce:p.nonce});
    const added=this.db.prepare("INSERT OR IGNORE INTO mobile_jobs VALUES(?,?,?,?,?,'Pending')").run(g,this.owner,p.nonce,p.due,draft);
    if(!added.changes){
     const previous=this.db.prepare("SELECT draft,due,status FROM mobile_jobs WHERE n=? AND g=? AND owner=?").get(p.nonce,g,this.owner);
     check(previous?.draft===draft&&previous.due===p.due&&previous.status==='Pending','This reference was already used. Check scheduled posts.');
    }
    this.db.prepare("DELETE FROM mobile_jobs WHERE g=? AND due<? AND status NOT IN ('Pending','Sending')").run(g,Date.now()-604800000);
    return {scheduled:true}
   }
   return msg(await a.post(channel,payload,p.nonce,files),b.userId)
  }
  const item=path+'/'+id(p.id);
  if(route==='pin'||route==='unpin'){await a.send(route==='pin'?'PUT':'DELETE','/channels/'+channel+'/messages/pins/'+p.id);return {ok:true}}
  choose(route,['edit','delete']);const m=await get(item);
  check(valid(),'Phone disconnected.');
  check(m.author?.id===b.userId&&!m.components?.length&&!b.store.hasGiveaway(p.id),'Only ordinary posts from Feurio can be changed here.');
  if(route==='delete')await a.send('DELETE',item);else await a.edit(channel,p.id,{content:limit(p.body,2000)});
  return {ok:true}
 }
}
