'use strict';
const {spawn}=require('node:child_process');
const {createHash,randomBytes,randomUUID}=require('node:crypto');
const {existsSync}=require('node:fs');
const path=require('node:path');
const {fail}=require('../store.cjs');
const {instanceSettings}=require('./directory.cjs');

const heartbeatInterval=6000, publisherRecoveryWindow=60000;
const sourcePattern=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
const msg={
  config:[503,'请先在好友服务配置小星球地址和居民发布器。'],
  session:[409,'账号或连接已更换，请重新打开自己的小星球。'],
  binding:[403,'请在自己的小星球重新连接居民。'],
  empty:[409,'请先在 AI 联系人中取得可展示的 Bothouse 角色。'],
  in_use:[409,'当前账号已连接另一颗星球，请先在原星球断开。'],
  busy:[429,'居民发布器正忙，请稍后再试。'],
  unavailable:[503,'未能确认居民更新。请确认世界与 Bothouse 都在运行，再重试。']
};
const problem=reason=>fail(msg[reason][0],'planet_'+reason,msg[reason][1]);
function configuredOrigin(value){
  try{
    const u=new URL(value);
    if(u.origin===value&&(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname)))return u.origin;
  }catch{}
  return null;
}

function planetPublishers({store,bothouse,socialOrigin,env=process.env}){
  const origin=configuredOrigin(env.LITTLE_WORLDS_ORIGIN);
  const publisher=env.SOCIAL_LITTLE_WORLDS_PUBLISHER;
  const {config,python}=instanceSettings(env);
  const configured=()=>Boolean(origin&&bothouse&&path.isAbsolute(publisher||'')&&existsSync(publisher)&&existsSync(config));
  const jobs=new Map(),pending=new Map();
  let closed=false,workers=0;
  function view(account){
    const job=jobs.get(account);
    return {account,available:configured(),worldOrigin:origin,active:!!job?.ready,sourceId:job?.ready?job.sourceId:null};
  }
  function sessionAlive(job){
    return !closed&&!!store.one('SELECT 1 FROM sessions WHERE account=? AND digest=? AND expires>?',job.account,job.session,Date.now());
  }
  async function control(job,action){
    let response;
    try{
      response=await fetch(origin+'/api/resident-feed/'+action,{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+job.token,'Content-Type':'application/json'},
        body:JSON.stringify(action==='check'?{account:job.account,socialOrigin:socialOrigin(),sourceId:job.sourceId}:{})});
      if([401,403,404].includes(response.status)){
        if(action==='pause')return;  // The owner may already have revoked this slot.
        problem('binding');
      }
      if(!response.ok)problem('unavailable');
      const verified=await response.json();
      if(verified.ok!==true)problem('unavailable');
      return verified;
    }catch(e){if(e.status)throw e;problem('unavailable');}
    finally{if(response&&!response.bodyUsed)await response.body?.cancel();}
  }
  const tickets=new Map();
  const homeRow=account=>store.one(`SELECT h.*,s.account IS NOT NULL AS restricted
    FROM friend_world_homes h LEFT JOIN selected_visit_homes s USING(account,issuer,world)
    WHERE h.account=? AND h.issuer=? AND h.world=?`,account,socialOrigin(),origin);
  const validPlanet=id=>typeof id==='string'&&/^p-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(id);
  function issueTicket(account,session,body){
    if(account!==body.expectedAccount)problem('session');
    if(!origin||body.worldOrigin!==origin)problem('config');
    return mintTicket({account,session});
  }
  function mintTicket(grant){
    const now=Date.now();
    let pendingForSession=0;
    for(const [key,entry] of tickets){
      if(entry.expires<=now)tickets.delete(key);
      else if(entry.session===grant.session)pendingForSession++;
    }
    if(pendingForSession>=12)problem('busy');
    if(tickets.size>=4096)problem('busy');
    const ticket=randomBytes(32).toString('hex');
    tickets.set(ticket,{...grant,expires:now+60000});
    return {ticket};
  }
  const hash=value=>createHash('sha256').update(value).digest('hex');
  function redeemTicket({ticket,worldOrigin,visitorCheck}){
    if(visitorCheck!==undefined&&visitorCheck!==true)problem('binding');
    const grant=tickets.get(ticket);
    if(!grant||worldOrigin!==origin||!origin)problem('binding');
    tickets.delete(ticket);
    if(grant.expires<=Date.now()||!sessionAlive(grant))problem('session');
    // The directory ticket stays server-side and may only redeem for the read-only home route.
    if(grant.directory&&(visitorCheck||!sameDirectoryGrant(grant.account,grant.directory)))problem('binding');
    let instance=store.one('SELECT id FROM world_friends_instance WHERE singleton=1');
    if(!instance){
      if(grant.directory)problem('binding');
      store.run('INSERT OR IGNORE INTO world_friends_instance VALUES(1,?)',randomUUID());
      instance=store.one('SELECT id FROM world_friends_instance WHERE singleton=1');
    }
    const subject=grant.directory?.number??grant.account;
    const row=grant.directory?null:homeRow(subject);
    // Only the configured world receives this separate, read-only capability.
    const visitAccess=visitorCheck?hash('friends-world-visit/v1\0'+grant.session):undefined;
    if(visitAccess)store.run('INSERT OR IGNORE INTO world_visit_checks VALUES(?,?)',hash(visitAccess),grant.session);
    return {account:subject,worldOrigin,instanceId:instance.id,visitAccess,
      legacy:row?.resident_source?{sourceId:row.resident_source,planetId:row.planet}:null};
  }
  function visitMode(row){
    if(!row?.planet)return 'closed';
    if(row.visits==='closed')return row.restricted?'selected':'closed';
    return 'all'; // Explicit sharing and legacy resident-linked sharing follow the current friendship.
  }
  const currentVisitors=`FROM active_feed_friendships f JOIN users u ON u.number=f.account AND u.kind='human'
    LEFT JOIN selected_visit_friends g ON g.account=f.owner AND g.issuer=? AND g.world=?
      AND g.visitor=f.account AND g.friendship_revision=f.revision
    WHERE f.owner=? AND f.account<>f.owner`;
  function audience(account){
    const row=homeRow(account),mode=visitMode(row);
    const rows=store.all(`SELECT u.number,u.name AS displayName,f.revision,g.visitor IS NOT NULL AS selected
      ${currentVisitors} ORDER BY u.number`,socialOrigin(),origin,account);
    const revision=hash(JSON.stringify([account,socialOrigin(),origin,row?.revision??0,rows.map(r=>[r.number,r.revision])]));
    return {account,sharing:mode!=='closed',mode,revision,
      friends:rows.map(({number,displayName})=>({number,displayName})),
      selectedNumbers:mode==='selected'?rows.filter(r=>r.selected).map(r=>r.number):[]};
  }
  function visits(account,detailed=false){
    if(detailed){
      // A deferred read transaction pins the home and the relationship generations to one snapshot.
      store.db.exec('BEGIN');
      try{return audience(account);}finally{store.db.exec('ROLLBACK');}
    }
    const row=homeRow(account);
    return {account,sharing:visitMode(row)!=='closed'};
  }
  async function shareVisits(account,session,body){
    if(account!==body.expectedAccount)problem('session');
    if(!origin||body.worldOrigin!==origin)problem('config');
    const detailed=Object.hasOwn(body,'mode');
    const mode=detailed?body.mode:body.sharing?'all':'closed';
    const numbers=detailed?body.selectedNumbers:[];
    if(detailed){
      if(!['closed','all','selected'].includes(mode)||typeof body.revision!=='string'||Object.hasOwn(body,'sharing')||
        !Array.isArray(numbers)||numbers.some(n=>typeof n!=='string')||
        numbers.length!==new Set(numbers).size||(mode!=='selected'&&numbers.length))
        fail(400,'planet_audience','请选择有效的访友范围。');
    }else if(typeof body.sharing!=='boolean'||Object.hasOwn(body,'selectedNumbers')||Object.hasOwn(body,'revision'))problem('binding');
    const keys=[account,socialOrigin(),origin];
    const initial=homeRow(account);
    function checkAudience(current){
      if(body.revision!==current.revision)fail(409,'planet_revision','好友或来访设置已变化，请重新核对。');
      const candidates=new Set(current.friends.map(r=>r.number));
      if(numbers.some(n=>!candidates.has(n)))fail(403,'friends_only','只能选择当前真人好友。');
    }
    let planet=initial?.planet??null;
    const before=detailed?visits(account,true):null;
    if(detailed)checkAudience(before);
    // Removing a visitor from a known home must work during a world outage.
    const narrowing=mode==='selected'&&validPlanet(planet)&&
      (before.mode==='all'||numbers.every(n=>before.selectedNumbers.includes(n)));
    if(mode!=='closed'&&!narrowing){
      const {ticket}=issueTicket(account,session,body);
      let verified;
      try{
        const response=await fetch(origin+'/api/friends-home',{method:'POST',redirect:'error',
          headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),body:JSON.stringify({ticket,expectedAccount:account})});
        if(!response.ok)problem('unavailable');
        verified=await response.json();
      }catch(error){if(error.status)throw error;problem('unavailable');}
      finally{tickets.delete(ticket);}
      if(verified?.ok!==true||verified.account!==account||!validPlanet(verified.planetId))
        fail(409,'planet_home','请先在自己的星球建立家园，再允许好友拜访。');
      planet=verified.planetId;
    }
    return store.transaction(()=>{
      if((detailed||mode!=='closed')&&!sessionAlive({account,session}))problem('session');
      if(detailed)checkAudience(audience(account));
      if(homeRow(account)?.revision!==initial?.revision)problem('session');
      store.run(`INSERT INTO friend_world_homes(account,issuer,world,visits,planet) VALUES(?,?,?,?,?)
        ON CONFLICT(account,issuer,world) DO UPDATE SET visits=excluded.visits,revision=revision+1,
        resident_source=CASE WHEN planet=excluded.planet THEN resident_source END,planet=excluded.planet`,
        ...keys,mode==='all'?'allowed':'closed',planet);
      if(mode==='selected'){
        store.run('INSERT INTO selected_visit_homes VALUES(?,?,?)',...keys);
        for(const number of numbers)store.run(`INSERT INTO selected_visit_friends
          SELECT ?,?,?,f.account,f.revision FROM active_feed_friendships f WHERE f.owner=? AND f.account=?`,
          ...keys,account,number);
      }
      return detailed?audience(account):visits(account);
    });
  }
  function permittedHome(visitor,owner,planet){
    // Both Friends navigation and the world's in-visit check use the same snapshot.
    return store.one(`SELECT h.planet,u.name AS displayName FROM friend_world_homes h
      JOIN users u ON u.number=h.account AND u.kind='human'
      JOIN active_feed_friendships f ON f.owner=h.account AND f.account=$visitor AND f.account<>h.account
      JOIN users v ON v.number=f.account AND v.kind='human'
      LEFT JOIN selected_visit_friends g ON g.account=h.account AND g.issuer=h.issuer AND g.world=h.world
        AND g.visitor=f.account AND g.friendship_revision=f.revision
      WHERE h.issuer=$issuer AND h.world=$world AND h.planet IS NOT NULL
        AND (${owner===null?'h.planet=$target':'h.account=$target'})
        AND (h.visits IN ('allowed','residents') OR g.visitor IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM friend_world_homes other WHERE other.issuer=h.issuer
          AND other.world=h.world AND other.planet=h.planet AND other.account<>h.account)`,
      {$issuer:socialOrigin(),$world:origin,$target:owner??planet,$visitor:visitor});
  }
  function friendPlanet(account,number){
    if(number===account||!store.direct(account,number)||store.user(number).kind!=='human')
      fail(403,'friends_only','请从真人好友的私聊打开。');
    const home=permittedHome(account,number,null);
    return {account,number,worldOrigin:origin,planetId:home?.planet??null};
  }
  let healthFlight;
  async function availableFriendPlanet(account,number){
    const destination=friendPlanet(account,number);
    if(!validPlanet(destination.planetId))return {...destination,planetId:null};
    // Share only the in-flight world health check. Each caller re-reads its own grant.
    healthFlight??=fetch(origin+'/healthz',{redirect:'error',signal:AbortSignal.timeout(2000)})
      .then(async response=>{
        if(!response.ok){await response.body?.cancel();return false;}
        return (await response.json())?.ok===true;
      }).catch(()=>false).finally(()=>{healthFlight=undefined;});
    const online=await healthFlight;
    const latest=friendPlanet(account,number);
    if(latest.planetId!==destination.planetId)return {...latest,planetId:null};
    if(!online)fail(503,'planet_offline','小星球暂时无法连接。');
    return {...latest,available:true};
  }
  function sameDirectoryGrant(account,{number,planetId,revision}){
    return friendPlanet(account,number).planetId===planetId&&homeRow(number)?.revision===revision;
  }
  async function friendPlanetSummary(account,number,session){
    if(store.user(account).kind!=='human')fail(403,'friends_only','请从真人好友的通讯录打开。');
    const revision=homeRow(number)?.revision;
    const destination=await availableFriendPlanet(account,number);
    if(!destination.available)return destination;
    const directory={number,planetId:destination.planetId,revision};
    const grant={account,session,directory};
    if(!sessionAlive(grant))problem('session');
    if(!sameDirectoryGrant(account,directory))return {account,number,worldOrigin:origin,planetId:null};
    const {ticket}=mintTicket(grant);
    let home,redeemed=false,readFailed=false;
    try{
      const response=await fetch(origin+'/api/friends-home',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(2500),
        body:JSON.stringify({ticket,expectedAccount:number})});
      if(response.ok){
        home=await response.json();
        redeemed=!tickets.has(ticket);
      }
      else{
        await response.body?.cancel();
        readFailed=response.status>=500;
      }
    }catch{readFailed=true;}
    finally{tickets.delete(ticket);}
    if(!sessionAlive(grant))problem('session');
    if(!sameDirectoryGrant(account,directory))return {account,number,worldOrigin:origin,planetId:null};
    if(readFailed)fail(503,'planet_offline','小星球暂时无法连接。');
    if(!redeemed||home?.ok!==true||home.account!==number||home.planetId!==destination.planetId)
      return {account,number,worldOrigin:origin,planetId:null};
    const name=typeof home.planetName==='string'?home.planetName.trim():'';
    const planetName=name&&Array.from(name).length<=32&&!/[<>\u0000-\u001f\u007f]/u.test(name)?name:null;
    return {...destination,planetName};
  }
  function visitStatus(access,{worldOrigin,planetId}){
    if(!origin||worldOrigin!==origin||!validPlanet(planetId)||!/^[a-f0-9]{64}$/u.test(access))problem('binding');
    const session=store.one(`SELECT s.account FROM world_visit_checks v JOIN sessions s ON s.digest=v.session
      WHERE v.access=? AND s.expires>?`,hash(access),Date.now());
    if(!session)problem('session');
    const home=permittedHome(session.account,null,planetId);
    if(!home)return {allowed:false};
    const displayName=home.displayName.trim();
    return displayName?{allowed:true,displayName}:{allowed:true};
  }
  const pairingRevision=account=>store.one('SELECT revision FROM bothouse_links WHERE account=?',account)?.revision??null;
  const storedPublisher=account=>store.one(`SELECT account,session,planet,source AS sourceId,token,pairing_revision AS pairingRevision
    FROM world_resident_publishers WHERE account=? AND issuer=? AND world=?`,account,socialOrigin(),origin);
  function detach(job){
    if(jobs.get(job.account)===job)jobs.delete(job.account);
    clearTimeout(job.timer);
    job.child?.kill();
  }
  function stop(job){
    detach(job);
    if(closed)return;
    store.run('DELETE FROM world_resident_publishers WHERE account=? AND issuer=? AND world=? AND token=?',
      job.account,socialOrigin(),origin,job.token);
    return job.pausing??=control(job,'pause');
  }
  function current(job){
    if(jobs.get(job.account)!==job||!sessionAlive(job)||pairingRevision(job.account)!==job.pairingRevision)
      problem('session');
    if(job.durable){
      const home=homeRow(job.account);
      if(home?.planet!==job.planet||home?.resident_source!==job.sourceId)problem('binding');
    }
  }
  async function heartbeat(job){
    current(job);
    if(workers>=4)problem('busy');
    workers++;
    try{
      return await new Promise((resolve,reject)=>{
        const child=job.child=spawn(python,['-I','-B','-X','utf8',path.join(__dirname,'world-publish.py'),publisher,config,origin],
          {windowsHide:true,env:Object.fromEntries(['PATH','SystemRoot','WINDIR','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA','LANG','LC_ALL'].filter(k=>env[k]).map(k=>[k,env[k]])),
            stdio:['pipe','pipe','ignore']});
        const deadline=setTimeout(()=>child.kill(),30000);
        let buf='',count=null,dirState='offline',reading=false,directorySeen=false;
        const cleanup=()=>{clearTimeout(deadline);if(job.child===child)job.child=null;};
        child.once('error',e=>{cleanup();reject(e);});
        child.stdin.on('error',()=>{});
        child.stdout.setEncoding('utf8').on('data',chunk=>{
          buf+=chunk;
          if(buf.length>2048){child.kill();return;}
          for(let newline;(newline=buf.indexOf('\n'))>=0;){
            const line=buf.slice(0,newline).trim();buf=buf.slice(newline+1);
            if(line==='directory'&&!reading){
              reading=true;
              Promise.resolve().then(async()=>{
                current(job);
                const {contacts,directoryStatus}=await bothouse.list(job.account);
                current(job);
                const ids=contacts.filter(r=>r.source==='bothouse'&&/^bh_[a-f0-9]{21}$/u.test(r.number)).map(r=>r.number);
                directorySeen=true;dirState=ids.length?'has_ids':directoryStatus==='offline'?'offline':'empty';
                const output=JSON.stringify(ids);
                if(output.length>=1024*1024)throw Error();
                reading=false;child.stdin.write(output+'\n');
              }).catch(()=>child.kill());
            }else{
              try{
                const result=JSON.parse(line);
                if(!Number.isSafeInteger(result.count)||result.count<0||count!==null)throw Error();
                count=result.count;
              }catch{child.kill();}
            }
          }
        });
        child.once('close',code=>{
          cleanup();
          try{
            current(job);
            if(code!==0||!directorySeen||count===null)problem('unavailable');
            if(count===0)problem(dirState==='empty'?'empty':'unavailable');
            resolve();
          }catch(e){reject(e);}
        });
        child.stdin.write(JSON.stringify(job.token)+'\n');
      });
    }finally{workers--;}
  }
  function schedule(job,delay=heartbeatInterval){
    job.timer=setTimeout(async()=>{
      if(jobs.get(job.account)!==job)return;
      // Keep at most one sample in flight per slot and defer saturated ticks.
      if(workers>=4&&sessionAlive(job)){schedule(job);return;}
      try{
        current(job);
        if(!job.ready){
          if(!configured())problem('unavailable');
          const verified=await control(job,'check');
          current(job);
          if(verified.planetId!==job.planet)problem('binding');
        }
        if(workers>=4){schedule(job);return;}
        await heartbeat(job);
        current(job);
        job.ready=true;
        job.lastPublished=Date.now();
      }catch(error){
        if(jobs.get(job.account)!==job)return;
        // On startup a valid grant can wait for the world or the directory to come up.
        // Revoked grants fail closed, and the world expires any unsampled roster.
        if(error.code!=='planet_unavailable'||!sessionAlive(job)||
           (job.ready&&Date.now()-job.lastPublished>=publisherRecoveryWindow)){
          await stop(job)?.catch(()=>{});
          return;
        }
      }
      schedule(job);
    },delay);
    job.timer.unref();
  }
  function start(){
    if(!origin||!bothouse)return;
    const issuer=socialOrigin();
    store.run(`DELETE FROM world_resident_publishers WHERE issuer=? AND world=?
      AND session IN (SELECT digest FROM sessions WHERE expires<=?)`,issuer,origin,Date.now());
    for(const row of store.all(`SELECT account FROM world_resident_publishers WHERE issuer=? AND world=?
        ORDER BY account LIMIT 32`,issuer,origin)){
      const job={...storedPublisher(row.account),durable:true};
      jobs.set(job.account,job);
      schedule(job,0);
    }
  }
  async function change(account,session,body){
    if(body.expectedAccount!==account)problem('session');
    if(!sourcePattern.test(body.sourceId||''))problem('binding');
    const existing=jobs.get(account),checking=pending.get(account);
    if([existing,checking].some(j=>j&&j.sourceId!==body.sourceId))problem('in_use');
    if(body.action==='disconnect'){
      if(checking)pending.delete(account);
      const saved=existing??(origin&&storedPublisher(account));
      store.run(`UPDATE friend_world_homes SET resident_source=NULL,visits=CASE WHEN visits='residents' THEN 'closed' ELSE visits END,
        revision=revision+1 WHERE account=? AND issuer=? AND world=? AND resident_source=?`,account,socialOrigin(),origin,body.sourceId);
      if(saved?.sourceId===body.sourceId)await stop(saved);
      return view(account);
    }
    if(body.action!=='connect'||!configured()||body.worldOrigin!==origin)problem('config');
    if(!/^[a-f0-9]{64}$/u.test(body.token||''))problem('binding');
    if(checking){
      if(checking.session===session&&checking.token===body.token)return checking.promise;
      problem('busy');
    }
    if(!existing&&jobs.size+pending.size>=32)problem('busy');
    const job={account,session,token:body.token,sourceId:body.sourceId,pairingRevision:pairingRevision(account)};
    pending.set(account,job);
    job.promise=(async()=>{
      // A claimed world slot must match this server, this social account and this owner.
      // Never cancel an existing publisher until the replacement has proved its own grant.
      const verified=await control(job,'check');
      if(!validPlanet(verified.planetId))problem('unavailable');
      try{
        if(pending.get(account)!==job||!sessionAlive(job))problem('session');
        job.planet=verified.planetId;
        const home=homeRow(account);
        if(home?.planet&&home.planet!==job.planet)problem('in_use');
        if(existing?.ready&&existing.token===job.token&&existing.session===session)return view(account);
        if(existing){
          if(existing.token!==job.token)await stop(existing).catch(()=>{});
          else {clearTimeout(existing.timer);existing.child?.kill();}
        }
        if(pending.get(account)!==job||!sessionAlive(job))problem('session');
        jobs.set(account,job);
        await heartbeat(job);current(job);
        const issuer=socialOrigin();
        store.transaction(()=>{
          const home=homeRow(account);
          if(home?.planet&&home.planet!==job.planet)problem('in_use');
          store.run(`INSERT INTO friend_world_homes(account,issuer,world,planet,resident_source,visits) VALUES(?,?,?,?,?,'residents')
            ON CONFLICT(account,issuer,world) DO UPDATE SET planet=excluded.planet,resident_source=excluded.resident_source,revision=revision+1`,
            account,issuer,origin,job.planet,job.sourceId);
          store.run(`INSERT INTO world_resident_publishers(account,issuer,world,session,planet,source,token,pairing_revision)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account,issuer,world) DO UPDATE SET session=excluded.session,
            planet=excluded.planet,source=excluded.source,token=excluded.token,pairing_revision=excluded.pairing_revision`,
            account,issuer,origin,session,job.planet,job.sourceId,job.token,job.pairingRevision);
        });
        job.durable=true;job.ready=true;job.lastPublished=Date.now();schedule(job);return view(account);
      }catch(e){
        // A late pass cannot stop a newer source that now owns this token.
        const next=jobs.get(account),nextPending=pending.get(account);
        if((!next||next===job||next.token!==job.token)&&(!nextPending||nextPending===job||nextPending.token!==job.token))
          await stop(job)?.catch(()=>{});
        if(e.status)throw e;problem('unavailable');
      }
    })();
    try{return await job.promise;}finally{if(pending.get(account)===job)pending.delete(account);}
  }
  function cancel(predicate){
    for(const [a,p] of pending)if(predicate(p))pending.delete(a);
    for(const j of [...jobs.values()])if(predicate(j))void stop(j)?.catch(()=>{});
  }
  function unpair(account){
    cancel(j=>j.account===account);
    if(origin){
      const saved=storedPublisher(account);
      if(saved)void stop(saved)?.catch(()=>{});
    }
    store.run(`UPDATE friend_world_homes SET visits='closed',revision=revision+1
      WHERE account=? AND issuer=? AND world=? AND visits='residents'`,account,socialOrigin(),origin);
  }
  return {start,view,change,friendPlanet,availableFriendPlanet,friendPlanetSummary,issueTicket,redeemTicket,visits,shareVisits,visitStatus,unpair,
    endSession:d=>{if(d)cancel(j=>j.session===d);},
    close:()=>{
      closed=true;tickets.clear();pending.clear();
      // Service shutdown releases workers and keeps confirmed grants for the next start.
      for(const job of jobs.values())detach(job);
    }};
}
module.exports={planetPublishers};
