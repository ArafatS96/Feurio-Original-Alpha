import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Bot } from '../src/bot.js';
import { Store } from '../src/storage.js';
import { ApiError, Rest } from '../src/discord/rest.js';
import { commands } from '../src/commands.js';
import { rules, payload, limits } from '../src/services/automod-rules.js';

const home='100000000000000011', other='100000000000000012', me='100000000000000013';
const admin='100000000000000014';
const path='/guilds/'+home+'/auto-moderation/rules';
const globalPath='/applications/'+me+'/commands';
let seq=200000000000000000n;
const id=()=>String(seq++);
const entry=(r,creator_id=me)=>({...structuredClone(payload(r)),creator_id,guild_id:home,id:id()});
const ready={application:{id:me},user:{id:me},guilds:[{id:home},{id:other}]};

function fixture(t) {
  const store=new Store(':memory:',home);
  t.after(()=>store.close());
  const calls=[],list=[],globals=[];
  const api={async send(method,url,data){
    calls.push({method,url,data});
    if(url===globalPath && method==='GET')return globals;
    if(method==='DELETE' && url.startsWith(globalPath+'/'))return null;
    if(url===('/applications/'+me+'/guilds/'+home+'/commands') && method==='PUT')return commands;
    assert.ok(url===path||url.startsWith(path+'/'));
    if(method==='GET')return structuredClone(list);
    if(method==='POST'){
      const saved={...structuredClone(data),creator_id:me,id:id(),guild_id:home};
      list.push(saved);
      return saved;
    }
    if(method==='PATCH'){
      const item=list.find(r=>url===path+'/'+r.id);
      assert.deepEqual(data,{enabled:true});
      return Object.assign(item,data);
    }
    assert.fail('Unexpected method '+method);
  }};
  const bot=new Bot(store,api,{online:true,send:()=>true});
  const join=(guild=home)=>bot.event('GUILD_CREATE',{id:guild,member_count:10});
  const tick=async()=>{
    bot.tick();
    await bot.autoMod.running;
    await setImmediate();
  };
  const login=async()=>{bot.event('READY',ready);join();await tick();};
  return {bot,list,calls,api,globals,join,tick,login};
}

test('automatic start with no dashboard or interactions installs all 10 native defaults',async t=>{
  const {login,bot,list,calls}=fixture(t);
  await login();
  assert.equal(bot.store.config().channel,null);
  assert.equal(list.length,10);
  assert.ok(list.every(r=>r.enabled && r.guild_id===home));
  assert.equal(list.filter(r=>r.actions[0].type===1 && r.event_type===1).length,9);
  assert.equal(list.at(-1).event_type,2);
  assert.deepEqual(list.at(-1).actions,[{type:4}]);
  for(const [type,n] of limits)assert.equal(list.filter(r=>r.trigger_type===type).length,n);
  assert.deepEqual(calls.filter(c=>c.method==='PUT').map(c=>c.data),[commands]);
  assert.ok(!JSON.stringify(commands).includes('automod'));
  assert.doesNotMatch(JSON.stringify(bot.panel.render(bot.store.config())),/automod/i);
  assert.ok(!calls.some(c=>c.url.includes(other)));
});

test('foreign guilds and stale buttons cannot trigger reads or writes',async t=>{
  const {bot,join,tick,calls}=fixture(t);
  bot.event('READY',{...ready,guilds:[{id:other}]});
  join(other);
  await tick();
  for(const data of [{name:'automod',options:[{name:'setup'}]},{custom_id:'am:apply:0123'}]){
    const i={type:data.name?2:3,data,member:{permissions:'8',user:{id:admin}}};
    assert.match(await bot.handle({...i,guild_id:other}),/different server/);
    await bot.handle({...i,guild_id:home});
  }
  assert.ok(!calls.some(c=>c.url.includes('auto-moderation')||c.url.includes(other)));
  join();
  await tick();
  assert.equal(calls.filter(c=>c.method==='POST').length,10);
});

test('only the exact legacy global slash command is retired',async t=>{
  const {globals,login,calls}=fixture(t);
  const old={id:id(),name:'automod',type:1,application_id:me};
  globals.push({...old,id:id(),name:'help'},{...old,id:id(),type:3},{...old,id:id(),application_id:other},old);
  await login();
  assert.deepEqual(calls.filter(c=>c.method==='DELETE').map(c=>c.url),[globalPath+'/'+old.id]);
  assert.ok(!calls.some(c=>c.method!=='GET' && c.url===globalPath));
});

test('reconnect, duplicate guild events and restart do not recreate rules',async t=>{
  const {login,calls,list,join,tick,bot}=fixture(t);
  await login();
  join(); join(other); await tick();
  bot.event('GUILD_DELETE',{id:home,unavailable:true});
  join(); await tick();
  await login();
  assert.equal(list.length,10);
  assert.equal(calls.filter(c=>c.method==='POST').length,10);
});

test('only owned, recognized paused defaults are resumed, preserving custom settings',async t=>{
  const {login,calls,list}=fixture(t);
  const paused={...entry(rules[1]),enabled:false,exempt_channels:[id()]};
  const external={...entry(rules[3],admin),enabled:false};
  const renamed={...entry(rules[5],admin),name:'Existing filter'};
  list.push(paused,external,renamed);
  await login();
  assert.equal(paused.enabled,true);
  assert.equal(paused.exempt_channels.length,1);
  assert.equal(external.enabled,false);
  assert.deepEqual(calls.filter(c=>c.method==='PATCH').map(c=>c.url),[path+'/'+paused.id]);
  assert.equal(list.length,10);
  assert.equal(list.filter(r=>r.name===payload(rules[5]).name).length,0);
});

test('occupied custom slots leave unrelated rules untouched',async t=>{
  const {login,list}=fixture(t);
  for(let j=0;j<6;j++)list.push({...entry(rules[1],admin),name:'Custom '+j,trigger_metadata:{keyword_filter:['term'+j]}});
  const before=structuredClone(list);
  await login();
  assert.deepEqual(list.slice(0,6),before);
  assert.equal(list.length,10);
});

test('permission restoration retries automatically without any user interaction',async t=>{
  const {login,bot,api,list}=fixture(t);
  const send=api.send;
  api.send=(m,url,d)=>{if(url===path)throw new ApiError(403);return send(m,url,d);};
  await login();
  assert.equal(list.length,0);
  assert.ok(Number.isFinite(bot.autoMod.next));
  api.send=send;
  await bot.autoMod.tick(bot.autoMod.next);
  assert.equal(list.length,10);
});

test('one rejected trigger does not stop the other rules',async t=>{
  const {login,api,list}=fixture(t);
  const send=api.send;
  api.send=(m,url,d)=>{if(m==='POST'&&d.trigger_type===3)throw new ApiError(400,50035);return send(m,url,d);};
  await login();
  assert.equal(list.length,9);
  assert.equal(list.at(-1).trigger_type,6);
});

test('lost POST response is reconciled before retry and never doubles the posted rule',async t=>{
  const {login,api,bot,list}=fixture(t);
  const send=api.send;
  api.send=async(m,url,d)=>{
    const result=await send(m,url,d);
    if(m==='POST')throw new ApiError(503);
    return result;
  };
  await login();
  assert.equal(list.length,1);
  api.send=send;
  await bot.autoMod.tick(bot.autoMod.next);
  assert.equal(list.length,10);
  assert.equal(new Set(list.map(r=>r.name)).size,10);
});

test('a foreign, invalid, or duplicate rule list never leads to a write',async t=>{
  const {login,api,bot,list}=fixture(t);
  const send=api.send;
  const r=entry(rules[0]);
  for(const result of [[{...r,guild_id:other}],[{id:id()}],[r,r],null]){
    api.send=(m,u,d)=>m==='GET'&&u===path?result:send(m,u,d);
    await login();
    assert.equal(list.length,0);
    assert.ok(Number.isFinite(bot.autoMod.next));
  }
});

test('unconfirmed and repeated IDs stop writes and schedule a fresh read',async t=>{
  const {login,api,bot,list}=fixture(t);
  const send=api.send;
  api.send=async(m,u,d)=>{
    const result=await send(m,u,d);
    if(m==='POST')return {...result,id:list[0].id};
    return result;
  };
  await login();
  assert.equal(list.length,2);
  assert.ok(Number.isFinite(bot.autoMod.next));
});

test('overlapping ticks issue one sync, and removing bot during read cancels remaining writes',async t=>{
  const {bot,api,list,join}=fixture(t);
  const send=api.send;
  const gate=Promise.withResolvers();
  api.send=(m,u,d)=>u===path&&m==='GET'?gate.promise:send(m,u,d);
  bot.event('READY',ready);join();
  const run=bot.autoMod.tick();
  assert.equal(bot.autoMod.tick(),run);
  bot.event('GUILD_DELETE',{id:home});
  gate.resolve([]);
  await run;
  assert.equal(list.length,0);
});

test('real REST request serialization targets only configured guild and uses correct payloads',async t=>{
  const {bot,join}=fixture(t);
  const bodies=[];
  bot.autoMod.api=new Rest('fake',async(url,init)=>{
    assert.ok(url.endsWith(path));
    if(init.method==='GET')return Response.json([]);
    const data=JSON.parse(init.body);
    bodies.push(data);
    return Response.json({...data,id:id(),guild_id:home,creator_id:me});
  });
  bot.event('READY',ready);join();
  await bot.autoMod.tick();
  assert.deepEqual(bodies,rules.map(payload));
});
test('filters recognize common invites and impersonation links without flagging normal platform URLs',()=>{
  const regex=i=>new RegExp(rules[i].metadata.regex_patterns[0].replace('(?i)',''),'i');
  for(const url of ['https://Discord.gg/abc','discord.com/invite/example','discordapp.com/invite/test']) assert.ok(regex(1).test(url));
  for(const url of ['steamcornmunity.com','disc0rd-nitro.xyz']) assert.ok(regex(4).test(url));
  for(const url of ['discord.com/channels','steamcommunity.com','discord.gift/xyz','store.steampowered.com']){
    assert.ok(!regex(1).test(url) && !regex(4).test(url));
  }
});

test('keyword and pattern lengths, languages and mention threshold are valid',()=>{
  for (const r of rules) {
    for(const term of r.metadata?.keyword_filter??[]) {
      assert.match(term,/^[a-z *]+$/i);
      assert.ok(term.length<=60);
    }
    for(const pattern of r.metadata?.regex_patterns??[]) assert.ok(pattern.length<=260);
  }
  assert.equal(rules.find(r=>r.type===5).metadata.mention_total_limit,5);
});
