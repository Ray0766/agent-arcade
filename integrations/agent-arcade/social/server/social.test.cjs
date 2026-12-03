'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fork} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {SocialStore} = require('./store.cjs');
const {moderate} = require('./moderate.cjs');
const {provisionAi,bindAi} = require('./ai-adapter.cjs');
const {createServer} = require('./http.cjs');
const {createHash} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');

function client(base) {
  let cookie = '';
  return async function request(endpoint,body,status=200,headers={}) {
    const multipart=body instanceof FormData;
    const res = await fetch(base()+'/api/v1'+endpoint,{
      method:body === undefined ? 'GET' : 'POST',
      headers:{...(!multipart&&{'Content-Type':'application/json'}),Cookie:cookie,...headers},
      body:multipart?body:JSON.stringify(body)
    });
    const next = res.headers.get('Set-Cookie');
    if (next) cookie = next.split(';')[0];
    if(res.headers.get('content-type')==='image/png'){
      assert.equal(res.status,status,endpoint);
      return Buffer.from(await res.arrayBuffer());
    }
    const data = await res.json();
    assert.equal(res.status,status,endpoint+' '+JSON.stringify(data));
    return data;
  };
}

test('authors can narrow existing Friends and group posts without losing photos or interaction history',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-narrow-post-'));
  const file=path.join(dir,'social.sqlite');
  let store=new SocialStore(file);
  let server;
  t.after(async()=>{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    store.db.close();
    await fs.rm(dir,{recursive:true,force:true});
  });
  async function start(){
    server=createServer(store).listen(0,'127.0.0.1');
    await once(server,'listening');
  }
  await start();
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const [a,b,c]=Array.from({length:3},()=>client(base));
  const [owner,reader,other]=['narrow_owner','narrow_reader','narrow_other'];
  for(const [session,number] of [[a,owner],[b,reader],[c,other]])
    await session('/register',{number,password:'synthetic narrow post',displayName:number});
  async function link(session,number){
    const {request}=await a('/friend-requests',{number});
    await session('/friend-requests/'+request.id+'/accept',{});
  }
  await link(b,reader);
  await link(c,other);
  const {id:groupId}=await a('/contact-groups/create',{expectedAccount:owner,name:'摄影伙伴'});
  await a('/contact-groups/assign',{expectedAccount:owner,id:groupId,number:reader});
  const group={audience:'group',groupId,expectedRecipients:[reader]},feed='/friend-feed';
  const image=await fs.readFile(path.join(__dirname,'../client/art/whale.png'));
  const digest=createHash('sha256').update(image).digest('hex');
  const ownerRequest={expectedAccount:owner};
  const inbox=feed+'/replies-inbox',album=feed+'/'+owner+'/album';
  const list=async session=>(await session(feed+'?comments=1')).posts;
  const cases=[];
  for(const [type,extra] of [['friends',{}],['group',group]]){
    const body={...ownerRequest,clientId:'narrow_photo_'+type,text:'原始正文',...extra};
    const post=store.transaction(()=>store.publishFriendPost(owner,body,[{mime:'image/png',bytes:image,digest}]));
    const route=feed+'/'+post.id;
    await a(route+'/edit',{...ownerRequest,expectedText:body.text,text:'拍摄当天的笔记'});
    const root=(await b(route+'/comments',{expectedAccount:reader,clientId:'narrow_comment',text:'周末见'})).commentId;
    const reply=(await a(route+'/comments',{...ownerRequest,clientId:'narrow_reply',text:'九点到',replyTo:root})).commentId;
    const back=(await b(route+'/comments',{expectedAccount:reader,clientId:'narrow_answer',text:'收到',replyTo:reply})).commentId;
    await b(route+'/like',{expectedAccount:reader,active:true});
    assert.deepEqual(await b(route+'/images/1'),image);
    assert.equal((await b(inbox+'/'+reply)).targetId,root);
    assert.equal((await c(route,undefined,type==='group'?404:200)).post?.audience,type==='group'?undefined:'friends');
    cases.push({body,post,route,root,reply,back});
  }
  // Simulate the earlier trigger on a populated DB, then reopen through the upgrade path.
  await new Promise(resolve=>server.close(resolve));
  store.db.exec(`DROP TRIGGER clear_removed_post_images;
    CREATE TRIGGER clear_removed_post_images AFTER UPDATE OF removed_at ON friend_posts WHEN NEW.removed_at IS NOT NULL
    BEGIN DELETE FROM friend_post_images WHERE post=NEW.id; END;
    PRAGMA user_version=3;`);
  store.db.close();
  store=new SocialStore(file);
  await start();
  for(const {body,post,route,root,reply,back} of cases){
    const action=route+'/make-private';
    await b(action,ownerRequest,409);
    const unavailable=await b(feed+'/99999999/make-private',{expectedAccount:reader},404);
    assert.deepEqual(await b(action,{expectedAccount:reader},404),unavailable);
    assert.equal((await b(route)).post.id,post.id);
    const writes=await Promise.all([a(action,ownerRequest),a(action,ownerRequest)]);
    assert.deepEqual(writes[0],writes[1]);
    assert.equal(writes[0].post.id,post.id);
    assert.equal(writes[0].post.audience,'self');
    assert.equal(writes[0].post.createdAt,post.createdAt);
    assert.deepEqual(await a(route+'/images/1'),image);
    assert((await a(album)).photos.some(p=>p.id===post.id));
    assert.deepEqual((await a(route+'/comments')).comments.map(r=>r.id),[back,reply,root]);
    assert.equal((await a(inbox+'/'+back)).targetId,reply);
    assert.deepEqual((await list(a)).find(p=>p.id===post.id).likes,{count:1,mine:false});
    for(const [session,account] of [[b,reader],[c,other]]){
      assert(!(await list(session)).some(p=>p.id===post.id));
      assert(!(await session(album)).photos.some(p=>p.id===post.id));
      const missing=await session(feed+'/99999999',undefined,404);
      assert.deepEqual(await session(route,undefined,404),missing);
      assert.deepEqual(await session(route+'/images/1',undefined,404),await session(feed+'/99999999/images/1',undefined,404));
      assert.deepEqual(await session(route+'/comments?comment='+root,undefined,404),missing);
      assert.deepEqual(await session(route+'/comments',{expectedAccount:account,clientId:'narrow_denied',text:'不可达'},404),missing);
      assert.deepEqual(await session(route+'/like',{expectedAccount:account,active:true},404),missing);
      assert(!(await session(inbox)).replies.some(r=>r.id===reply));
      await session(inbox+'/'+reply,undefined,404);
      await session(route+'/report',{reason:'旧链'},404,{'X-Social-Account':account});
    }
    assert.equal((await a(route+'/edit',{...ownerRequest,expectedText:'拍摄当天的笔记',text:'收起后的笔记'})).post.audience,'self');
    await a(action,{...ownerRequest,audience:'friends'},400);
    await a(route+'/edit',{...ownerRequest,expectedText:'收起后的笔记',text:'公开',audience:'friends'},400);
    const retry=store.transaction(()=>store.publishFriendPost(owner,body,[{mime:'image/png',bytes:image,digest}]));
    assert.equal(retry.audience,'self');
    assert.equal(retry.text,'收起后的笔记');
    await b(route,undefined,404);
  }
  const {post:privatePost}=await a(feed,{...ownerRequest,clientId:'private_from_birth',text:'只有自己',audience:'self'});
  assert.equal((await a(feed+'/'+privatePost.id+'/make-private',ownerRequest)).post.audience,'self');
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_narrowings').n,2);
  await new Promise(resolve=>server.close(resolve));
  store.db.close();
  store=new SocialStore(file);
  await start();
  for(const {post,route} of cases){
    assert.equal((await a(route)).post.audience,'self');
    await b(route,undefined,404);
    await a(route+'/delete',ownerRequest);
    await a(route+'/make-private',ownerRequest,404);
    assert.equal(store.one('SELECT count(*) AS n FROM friend_post_images WHERE post=?',post.id).n,0);
    assert.equal(store.one('SELECT count(*) AS n FROM friend_post_comments WHERE post=?',post.id).n,0);
  }
});

test('an author can narrow the same Friends photo to a confirmed group without granting new access',async t=>{
  const actor=await consentFixture(t,{});
  const owner='stall_owner',zhou='stall_zhou',chen='stall_chen';
  const [a,b,c]=await Promise.all([actor(owner),actor(zhou),actor(chen)]);
  for(const [session,number] of [[b,zhou],[c,chen]]){
    const {request}=await a('/friend-requests',{number});
    await session('/friend-requests/'+request.id+'/accept',{});
  }
  const {id:groupId}=await a('/contact-groups/create',{expectedAccount:owner,name:'筹备人'});
  const assign=(number,id)=>a('/contact-groups/assign',{expectedAccount:owner,id,number});
  await assign(zhou,groupId);
  const bytes=await fs.readFile(path.join(__dirname,'../client/art/whale.png'));
  function draft(){
    const form=new FormData();
    for(const [key,value] of Object.entries({clientId:'stall_photo',text:'摊位草图',expectedAccount:owner}))form.append(key,value);
    form.append('images',new Blob([bytes],{type:'image/png'}),'stall.png');
    return form;
  }
  const headers={'X-Social-Account':owner};
  const {post}=await a('/friend-feed',draft(),200,headers);
  const route='/friend-feed/'+post.id, photo=route+'/images/1', comments=route+'/comments';
  const inbox='/friend-feed/replies-inbox',narrow=route+'/narrow-to-group';
  const payload={expectedAccount:owner,groupId,expectedRecipients:[zhou]};
  const comment=(session,account,text,clientId,replyTo)=>session(comments,{expectedAccount:account,text,clientId,replyTo});
  const {commentId:table}=await comment(b,zhou,'我负责右边那张桌子。','stall_table');
  const {commentId:old}=await comment(c,chen,'还有几点开始？','stall_time');
  const {commentId:reply}=await comment(a,owner,'十点碰面','stall_answer',old);
  assert.equal((await c(inbox+'/'+reply)).targetId,old);
  await assign(chen,groupId);
  assert.equal((await a(narrow,payload,409)).error.code,'feed_group_changed');
  assert.deepEqual(await c(photo),bytes);
  await assign(chen,null);
  await c(narrow,{...payload,expectedAccount:chen},404);
  for(const result of await Promise.all([a(narrow,payload),a(narrow,payload)])){
    assert.equal(result.post.id,post.id);
    assert.equal(result.post.audience,'group');
  }
  assert.deepEqual(await b(photo),bytes);
  assert.equal((await b(route)).post.id,post.id);
  await comment(b,zhou,'右桌安排好了。','stall_ready',table);
  await c(route,undefined,404);
  await c(photo,undefined,404);
  await c(comments+'?comment='+old,undefined,404);
  await c(comments,{expectedAccount:chen,text:'不可再写',clientId:'stall_denied'},404);
  await c(inbox+'/'+reply,undefined,404);
  assert.deepEqual((await c(inbox)).replies,[]);
  await assign(chen,groupId);
  await a(narrow,{...payload,expectedRecipients:[zhou,chen]},409);
  await c(route,undefined,404);
  assert.equal((await a('/friend-feed',draft(),200,headers)).post.id,post.id);
  await a(route+'/make-private',{expectedAccount:owner});
  await b(route,undefined,404);
  await a(narrow,payload,409);
});

test('group feed snapshots use confirmed recipients and the original friendship revision on every entry',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-group-feed-'));
  const file=path.join(dir,'social.sqlite');
  const store=new SocialStore(file);
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
    await fs.rm(dir,{recursive:true,force:true});
  });
  await once(server,'listening');
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const sessions=Array.from({length:4},()=>client(base));
  const [a,b,c,d]=sessions;
  const [owner,first,second,late]=['group_owner','group_first','group_second','group_late'];
  for(const [i,number] of [owner,first,second,late].entries())
    await sessions[i]('/register',{number,displayName:number,password:'synthetic group snapshot'});
  async function link(sender,receiver,number){
    const {request}=await sender('/friend-requests',{number});
    return (await receiver('/friend-requests/'+request.id+'/accept',{})).conversation.id;
  }
  const direct=await link(a,b,first);
  await link(a,c,second);
  await link(a,d,late);
  await link(b,c,second);
  const group=(action,fields)=>a('/contact-groups/'+action,{expectedAccount:owner,...fields});
  const {id:groupId}=await group('create',{name:'周末摄影'});
  const assign=(number,id=groupId)=>group('assign',{id,number});
  await assign(first);
  const feed='/friend-feed',inbox=feed+'/replies-inbox',album=feed+'/'+owner+'/album';
  const preview=(await a('/friends')).contactGroups.members.filter(m=>m.groupId===groupId).map(m=>m.number);
  assert.deepEqual(preview,[first]);
  const fields={expectedAccount:owner,clientId:'group_snapshot_photo',text:'分组照片',audience:'group',groupId};
  const image=await fs.readFile(path.join(__dirname,'../client/art/whale.png'));
  function photo(numbers){
    const form=new FormData();
    for(const [key,value] of Object.entries(fields))form.append(key,value);
    form.append('expectedRecipients',JSON.stringify(numbers));
    form.append('images',new Blob([image],{type:'image/png'}),'sample.png');
    return form;
  }
  const headers={'X-Social-Account':owner};
  await assign(second);
  const stale=await a(feed,photo(preview),409,headers);
  assert.equal(stale.error.code,'feed_group_changed');
  assert.equal(store.one('SELECT count(*) AS n FROM friend_posts').n,0);
  assert.deepEqual(await d(feed,{...fields,expectedAccount:late,expectedRecipients:[]},409),stale);
  await a(feed,{...fields,expectedRecipients:[first,first]},400);
  const {post}=await a(feed,photo([second,first]),200,headers);
  const pathToPost=feed+'/'+post.id,comments=pathToPost+'/comments',original=pathToPost+'/images/1';
  assert.equal((await b(pathToPost)).post.audience,'group');
  assert.deepEqual(await b(original),image);
  assert.deepEqual((await b(album)).photos.map(p=>p.id),[post.id]);
  const comment=(session,account,text,clientId,replyTo)=>session(comments,{expectedAccount:account,text,clientId,replyTo});
  const {commentId:target}=await comment(c,second,'第二位收件人的评论','group_target');
  const {commentId:reply}=await comment(b,first,'第一位收件人的回复','group_reply',target);
  const {commentId:ownerReply}=await comment(a,owner,'作者回复第一位收件人','group_owner_reply',reply);
  assert.equal((await c(inbox+'/'+reply)).targetId,target);
  assert.equal((await b(inbox+'/'+ownerReply)).targetId,reply);
  await b(pathToPost+'/like',{expectedAccount:first,active:true});
  const report=(await b(pathToPost+'/report',{reason:'合成举报'},200,{'X-Social-Account':first})).report;
  assert.equal(moderate(store,'show',report.id).targetRemoved,0);

  await assign(late);
  await assign(first,null);
  assert.equal((await b(pathToPost)).post.id,post.id);
  async function hidden(session,account){
    const missing=await session(feed+'/99999999',undefined,404);
    assert.deepEqual(await session(pathToPost,undefined,404),missing);
    assert.deepEqual(await session(comments+'?comment='+reply,undefined,404),missing);
    assert.deepEqual(await session(comments,{expectedAccount:account,text:'不可写',clientId:'group_denied'},404),missing);
    assert.deepEqual(await session(pathToPost+'/like',{expectedAccount:account,active:true},404),missing);
    await session(pathToPost+'/report',{reason:'不可举报'},404,{'X-Social-Account':account});
    assert.deepEqual(await session(original,undefined,404),await session(feed+'/99999999/images/1',undefined,404));
    assert(!(await session(feed+'?comments=1')).posts.some(p=>p.id===post.id));
    assert.deepEqual((await session(inbox)).replies,[]);
    await session(inbox+'/'+ownerReply,undefined,404);
  }
  await hidden(d,late);
  assert.deepEqual((await d(album)).photos,[]);
  assert.equal((await a(feed,photo([first,second]),200,headers)).post.id,post.id);
  assert.equal((await a(feed,photo([second,late]),409,headers)).error.code,'feed_conflict');
  const {post:later}=await a(feed,{...fields,clientId:'group_later_text',expectedRecipients:[late,second]});
  assert.equal((await d(feed+'/'+later.id)).post.id,later.id);
  await b(feed+'/'+later.id,undefined,404);
  await group('delete',{id:groupId});
  assert.deepEqual(await a(feed,{...fields,clientId:'group_gone_now',expectedRecipients:[]},409),stale);
  const edited=await a(pathToPost+'/edit',{expectedAccount:owner,expectedText:fields.text,text:'修改后的照片说明'});
  assert.equal((await a(feed,photo([first,second]),200,headers)).post.text,edited.post.text);
  const {moderation}=await a('/conversations/'+direct+'/messages?removedAfter=latest');
  await a('/conversations/'+direct+'/remove-friend',{expectedAccount:owner,number:first,revision:moderation.membershipRevision});
  await hidden(b,first);
  await b(album,undefined,404);
  await link(a,b,first);
  await hidden(b,first);
  assert.deepEqual((await b(album)).photos,[]);
  assert.equal((await a(feed,photo([first,second]),200,headers)).post.id,post.id);
  assert.deepEqual((await c(inbox)).replies,[]);
  await c(inbox+'/'+reply,undefined,404);
  const visible=(await c(feed+'?comments=1')).posts.find(p=>p.id===post.id);
  assert.deepEqual(visible.likes,{count:0,mine:false});
  assert.deepEqual(visible.recentComments.map(row=>row.id),[target,ownerReply]);
  assert.deepEqual(visible.recentComments[1].replyTo,{unavailable:true});
  assert.equal(visible.groupId,undefined);
  assert.equal(visible.expectedRecipients,undefined);
  assert(!JSON.stringify(visible).includes(first));
  const reopened=new SocialStore(file);
  try{
    assert.equal(reopened.readFriendPost(second,post.id).id,post.id);
    for(const account of [first,late])assert.throws(()=>reopened.readFriendPost(account,post.id),{code:'unknown_post'});
    assert.equal(reopened.one("SELECT count(*) AS n FROM friend_posts WHERE removed_at IS NULL OR (removed_at='owner-only' AND author=?)",owner).n,0);
  }finally{reopened.db.close();}
  const currentReport=(await c(pathToPost+'/report',{reason:'移除合成动态'},200,{'X-Social-Account':second})).report;
  moderate(store,'remove',currentReport.id);
  assert.equal(moderate(store,'show',currentReport.id).targetRemoved,1);
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_recipients WHERE post=?',post.id).n,0);
  await c(pathToPost,undefined,404);
  await a(original,undefined,404);
  assert.equal((await a(feed,photo([first,second]),409,headers)).error.code,'feed_removed');
});

test('private contact groups survive login and restart without changing the direct chat',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-contact-groups-'));
  const db=path.join(dir,'social.sqlite');
  let store,server,base;
  async function start(){
    store=new SocialStore(db);
    server=createServer(store).listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    store?.db.close();
    store=undefined;
  }
  t.after(async()=>{
    await stop();
    await fs.rm(dir,{recursive:true,force:true});
  });
  await start();
  const a=client(()=>base),b=client(()=>base);
  const accounts=['group_alpha','group_bravo'],password='synthetic group test';
  const [alpha,bravo]=accounts;
  await a('/register',{number:alpha,password,displayName:'同名'});
  await b('/register',{number:bravo,password,displayName:'同名'});
  const change=(session,account,action,fields,status=200)=>
    session('/contact-groups/'+action,{expectedAccount:account,...fields},status);
  const view=async session=>(await session('/friends')).contactGroups;
  const empty={groups:[],members:[]};
  const {id}=await change(a,alpha,'create',{name:' 周末 '});
  await change(a,alpha,'create',{name:'周末'},409);
  await change(a,alpha,'assign',{id,number:bravo},403);

  const request=(await a('/friend-requests',{number:bravo})).request;
  const {conversation:{id:chat}}=await b('/friend-requests/'+request.id+'/accept',{});
  const messages='/conversations/'+chat+'/messages';
  await a(messages,{clientId:'group_message_1',text:'分组前的私聊'});
  await change(a,alpha,'assign',{id,number:bravo.toUpperCase()});
  assert.deepEqual(await view(a),{groups:[{id,name:'周末'}],members:[{number:bravo,groupId:id}]});
  assert.deepEqual(await view(b),empty);
  await change(b,alpha,'delete',{id},409);
  await change(b,bravo,'rename',{id,name:'对方改名'},404);
  await change(b,bravo,'assign',{id,number:alpha},404);
  await change(b,bravo,'delete',{id},404);
  const {id:other}=await change(b,bravo,'create',{name:'周末'});
  await change(b,bravo,'assign',{id:other,number:alpha});
  await change(a,alpha,'rename',{id,name:'球友'});
  await a('/logout',{});
  await a('/friends',undefined,401);
  await stop();
  await start();
  await a('/login',{number:alpha,password});
  assert.deepEqual(await view(a),{groups:[{id,name:'球友'}],members:[{number:bravo,groupId:id}]});
  assert.deepEqual(await view(b),{groups:[{id:other,name:'周末'}],members:[{number:alpha,groupId:other}]});
  await change(a,alpha,'assign',{id:null,number:bravo});
  assert.deepEqual((await view(a)).members,[]);
  await change(a,alpha,'assign',{id,number:bravo});
  await change(a,alpha,'delete',{id});
  assert.deepEqual(await view(a),empty);
  assert.equal((await view(b)).members[0].groupId,other);
  assert.equal((await a('/friends')).friends[0].number,bravo);
  assert.equal((await a('/direct',{number:bravo})).conversation.id,chat);
  assert.equal((await a(messages)).messages[0].text,'分组前的私聊');
});

test('feed replies inbox paginates only visible direct replies to the viewer and anchors old comments',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const a=client(base),b=client(base),c=client(base);
  const owner='inbox_owner',viewer='inbox_viewer',replier='inbox_replier';
  for(const [session,number] of [[a,owner],[b,viewer],[c,replier]])
    await session('/register',{number,password:'synthetic feed replies inbox',displayName:number});
  async function link(from,to,number){
    const {request}=await from('/friend-requests',{number});
    return (await to('/friend-requests/'+request.id+'/accept',{})).conversation.id;
  }
  await link(a,b,viewer);
  await link(a,c,replier);
  const peer=await link(b,c,replier);
  const {post}=await a('/friend-feed',{expectedAccount:owner,clientId:'inbox_feed_post',text:'合成动态'});
  const postPath='/friend-feed/'+post.id,comments=postPath+'/comments',inbox='/friend-feed/replies-inbox';
  const write=(session,expectedAccount,clientId,text,replyTo)=>session(comments,
    {expectedAccount,clientId,text,...(replyTo!==undefined&&{replyTo})});
  const root=(await write(b,viewer,'root_comment_b','这一条是我的原评论。')).commentId;
  const other=(await write(a,owner,'root_comment_a','这一条是别人的原评论。')).commentId;
  await write(c,replier,'reply_to_owner','回复动态作者。',other);
  await write(c,replier,'top_level_comment','不是定向回复。');
  await write(b,viewer,'reply_to_myself','我自己的补充。',root);
  const ids=[];
  for(let index=0;index<22;index++)
    ids.push((await write(c,replier,'inbox_reply_'+index,'回复详情'.repeat(70),root)).commentId);
  const first=await b(inbox);
  assert.equal(first.account,viewer);
  assert.deepEqual(first.replies.map(row=>row.id),ids.slice(2).reverse());
  assert.equal(Array.from(first.replies[0].excerpt).length,161);
  assert.equal(first.replies[0].postId,undefined);
  assert.deepEqual((await b(inbox+'?before='+first.nextBefore)).replies.map(row=>row.id),ids.slice(0,2).reverse());
  assert.deepEqual((await c(inbox)).replies,[]);
  await c(inbox+'/'+ids[0],undefined,404);
  assert(!(await b(comments)).comments.some(row=>row.id===root));
  const anchor=await b(inbox+'/'+ids[0]);
  assert.equal(anchor.post.id,post.id);
  assert.equal(anchor.targetId,root);
  assert.deepEqual(anchor.comments.map(row=>row.id),[ids[0],root]);
  const {moderation}=await b('/conversations/'+peer+'/messages?removedAfter=latest');
  await b('/conversations/'+peer+'/remove-friend',{expectedAccount:viewer,number:replier,revision:moderation.membershipRevision});
  assert.equal((await b(postPath)).post.id,post.id);
  assert.equal((await b(comments+'?comment='+root)).comment.id,root);
  assert.deepEqual((await b(inbox)).replies,[]);
  assert.deepEqual(await b(inbox+'/'+ids[0],undefined,404),await b(inbox+'/99999999',undefined,404));
  const fromOwner=(await write(a,owner,'owner_inbox_reply','公开动态作者的回复。',root)).commentId;
  assert.equal((await b(inbox)).replies[0].id,fromOwner);
  store.run('DELETE FROM friend_post_comments WHERE id=?',root);
  assert.deepEqual((await b(inbox)).replies,[]);
  await b(inbox+'/'+fromOwner,undefined,404);
  const keep=(await write(b,viewer,'new_target_comment','删帖前仍可查看。')).commentId;
  const doomed=(await write(a,owner,'new_reply_comment','随后会删除动态。',keep)).commentId;
  await a(postPath+'/delete',{expectedAccount:owner});
  assert.deepEqual((await b(inbox)).replies,[]);
  await b(inbox+'/'+doomed,undefined,404);
});

test('feed comment replies bind the nonce and protect the target audience',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const a=client(base),b=client(base),c=client(base);
  const owner='reply_owner',friend='reply_friend',other='reply_other';
  for(const [session,number,displayName] of [[a,owner,'林晓'],[b,friend,'周宁'],[c,other,'小禾']])
    await session('/register',{number,password:'synthetic comment replies',displayName});
  for(const [session,number] of [[b,friend],[c,other]]){
    const {request}=await a('/friend-requests',{number});
    await session('/friend-requests/'+request.id+'/accept',{});
  }
  async function publish(clientId){
    const {post}=await a('/friend-feed',{expectedAccount:owner,clientId,text:'合成动态'});
    return '/friend-feed/'+post.id;
  }
  const first=await publish('replies_post_1'),second=await publish('replies_post_2');
  const path=first+'/comments';
  const root={expectedAccount:friend,clientId:'replies_root',text:'周六集合吗？'};
  const {commentId:target}=await b(path,root);
  const {commentId:otherTarget}=await a(second+'/comments',{...root,expectedAccount:owner});
  const response={expectedAccount:owner,clientId:'replies_response',text:'上午九点。',replyTo:target};
  const denied=await c(path,{...response,expectedAccount:other},404);
  assert.deepEqual(await a(path,{...response,replyTo:otherTarget},404),denied);
  assert.deepEqual(await c(path+'?comment='+target,undefined,404),denied);
  assert.deepEqual(await c(path+'?comment=99999999',undefined,404),denied);
  assert.equal((await a(path+'?comment='+target)).comment.text,root.text);
  await a(path,{...response,replyTo:String(target)},400);
  const writes=await Promise.all([a(path,response),a(path,response)]);
  assert.equal(writes[0].commentId,writes[1].commentId);
  const sent=writes[0].commentId;
  await a(path,{...response,text:'另一个回复'},409);
  const {replyTo:unused,...plain}=response;
  await a(path,plain,409);
  const bPage=await b(path);
  assert.equal(bPage.comments.length,2);
  const metadata={id:target,author:{number:friend,displayName:'周宁'}};
  assert.deepEqual(bPage.comments[0].replyTo,metadata);
  assert.equal(bPage.comments[1].replyTo,undefined);
  assert.deepEqual((await b(path+'?comment='+sent)).comment.replyTo,metadata);
  assert.deepEqual((await c(path)).comments.map(({id,replyTo})=>({id,replyTo})),[{id:sent,replyTo:{unavailable:true}}]);
  assert.deepEqual((await c('/friend-feed?comments=1')).posts.find(post=>'/friend-feed/'+post.id===first).recentComments[0].replyTo,
    {unavailable:true});
  const direct=store.direct(owner,friend).id;
  const {moderation}=await a('/conversations/'+direct+'/messages?removedAfter=latest');
  await a('/conversations/'+direct+'/remove-friend',{expectedAccount:owner,number:friend,revision:moderation.membershipRevision});
  assert.deepEqual((await a(path+'?comment='+sent)).comment.replyTo,{unavailable:true});
  await b(path,{...root,replyTo:sent},404);
  assert.deepEqual(await a(path,response,404),denied);
  store.run('DELETE FROM friend_post_comments WHERE id=?',target);
  await a(path,plain,409);
  await a(first+'/delete',{expectedAccount:owner});
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_comment_replies').n,0);
  await a(path+'?comment='+sent,undefined,404);
});

test('owner-only feed posts stay private across list, detail, album, interaction and edit',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const author=client(base),friend=client(base);
  const owner='audience_owner',viewer='audience_friend';
  for(const [session,number] of [[author,owner],[friend,viewer]])
    await session('/register',{number,password:'synthetic audience test',displayName:number});
  const {request}=await author('/friend-requests',{number:viewer});
  await friend('/friend-requests/'+request.id+'/accept',{});
  const publish={expectedAccount:owner,clientId:'audience_private',text:'只给自己看的原正文',audience:'self'};
  const oldPost=(await author('/friend-feed',{
    expectedAccount:owner,clientId:'audience_default',text:'旧客户发布的内容',
  })).post;
  const privateText=(await author('/friend-feed',publish)).post;
  const image={mime:'image/png',bytes:Buffer.from('audience image fixture'),digest:'audience-fixture'};
  const privatePhoto=store.transaction(()=>store.publishFriendPost(owner,{...publish,text:'',clientId:'audience_image'},[image]));
  const sharedPhoto=store.transaction(()=>store.publishFriendPost(owner,{
    ...publish,audience:'friends',clientId:'audience_shared',text:'共享图片',
  },[image]));
  await author('/friend-feed',{...publish,clientId:'bad_audience',audience:null},400);
  const listing=async (session,scope)=>(await session('/friend-feed?scope='+scope+'&comments=1')).posts;
  assert.deepEqual((await listing(friend,'friends')).map(p=>p.id),[sharedPhoto.id,oldPost.id]);
  assert.deepEqual((await listing(author,'mine')).map(p=>p.id),[sharedPhoto.id,privatePhoto.id,privateText.id,oldPost.id]);
  assert.equal((await friend('/friend-feed/'+oldPost.id)).post.audience,'friends');
  assert.equal((await author('/friend-feed/'+privateText.id)).post.text,publish.text);
  const album='/friend-feed/'+owner+'/album';
  assert.deepEqual((await friend(album)).photos.map(p=>p.id),[sharedPhoto.id]);
  assert.deepEqual((await author(album)).photos.map(p=>p.id),[sharedPhoto.id,privatePhoto.id]);
  assert.throws(()=>store.friendPostImage(viewer,String(privatePhoto.id),'1'),{code:'unknown_post_image'});
  assert.deepEqual(store.friendPostImage(owner,String(privatePhoto.id),'1').bytes,Uint8Array.from(image.bytes));
  const hidden='/friend-feed/'+privateText.id;
  const missing=await friend('/friend-feed/99999999',undefined,404);
  assert.deepEqual(await friend(hidden,undefined,404),missing);
  assert.deepEqual(await friend(hidden+'/comments',undefined,404),missing);
  assert.deepEqual(await friend(hidden+'/comments',{expectedAccount:viewer,clientId:'audience_comment',text:'不能评论'},404),missing);
  assert.deepEqual(await friend(hidden+'/like',{expectedAccount:viewer,active:true},404),missing);
  await friend(hidden+'/report',{reason:'不能举报'},404,{'X-Social-Account':viewer});
  assert.equal((await author(hidden+'/like',{expectedAccount:owner,active:true})).likes.count,1);
  await author(hidden+'/comments',{expectedAccount:owner,clientId:'audience_self_comment',text:'自己的记号'});
  assert.equal((await author(hidden+'/comments')).comments[0].text,'自己的记号');
  await friend(hidden+'/edit',{expectedAccount:viewer,expectedText:publish.text,text:'改写'},404);
  const {post:edited}=await author(hidden+'/edit',{expectedAccount:owner,expectedText:publish.text,text:'修改后的私密文字'});
  assert.equal(edited.audience,'self');
  assert.equal((await author('/friend-feed',publish)).post.text,edited.text);
  await author('/friend-feed',{...publish,audience:'friends'},409);
  await author(hidden+'/edit',{expectedAccount:owner,expectedText:edited.text,text:'尝试公开',audience:'friends'},400);
  assert.deepEqual(await friend(hidden,undefined,404),missing);
  // Older service versions use removed_at IS NULL for all feed readers.
  assert.deepEqual(store.all('SELECT id FROM friend_posts WHERE removed_at IS NULL ORDER BY id').map(p=>p.id),
    [oldPost.id,sharedPhoto.id]);
  await author('/friend-feed/'+privatePhoto.id+'/delete',{expectedAccount:owner});
  assert.throws(()=>store.friendPostImage(owner,String(privatePhoto.id),'1'),{code:'unknown_post_image'});
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_images WHERE post=?',privatePhoto.id).n,0);
});

test('author album pages contain only visible images by that author',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const author=client(base),friend=client(base),other=client(base);
  const owner='album_owner',viewer='album_viewer',stranger='album_stranger';
  for(const [session,number] of [[author,owner],[friend,viewer],[other,stranger]])
    await session('/register',{number,password:'synthetic album test',displayName:'合成同名'});
  const album='/friend-feed/'+owner+'/album';
  const unavailable=await other(album,undefined,404);
  assert.deepEqual(await other('/friend-feed/no_such_author/album',undefined,404),unavailable);
  const {request}=await author('/friend-requests',{number:viewer});
  const {conversation}=await friend('/friend-requests/'+request.id+'/accept',{});
  const photo={mime:'image/png',bytes:Buffer.from('fixture database blob'),digest:'album-test-fixture'};
  const publish=(account,index,images)=>store.transaction(()=>store.publishFriendPost(account,{
    text:'合成动态',clientId:'test_album_'+index,expectedAccount:account,
  },images));
  const posts=Array.from({length:13},(_,index)=>publish(owner,index,index===12?[photo,photo]:[photo]));
  publish(owner,'text_only',[]);
  publish(viewer,'other_author',[photo]);
  const first=await friend(album);
  assert.equal(first.account,viewer);
  assert.equal(first.author,owner);
  assert.equal(first.photos.length,13);
  assert.deepEqual(first.photos.slice(0,2).map(({id,position})=>[id,position]),[[posts[12].id,1],[posts[12].id,2]]);
  assert.equal(first.nextBefore,posts[1].id);
  const second=await friend(album+'?before='+first.nextBefore);
  assert.deepEqual(second.photos.map(({id,position})=>[id,position]),[[posts[0].id,1]]);
  assert.equal(second.nextBefore,null);
  assert.deepEqual(store.friendPostImage(viewer,String(posts[0].id),'1').bytes,Uint8Array.from(photo.bytes));
  await author('/friend-feed/'+posts[0].id+'/delete',{expectedAccount:owner});
  assert.deepEqual((await friend(album+'?before='+first.nextBefore)).photos,[]);
  assert.throws(()=>store.friendPostImage(viewer,String(posts[0].id),'1'),{code:'unknown_post_image'});
  const direct='/conversations/'+conversation.id;
  const {moderation}=await author(direct+'/messages?removedAfter=latest');
  await author(direct+'/remove-friend',{expectedAccount:owner,number:viewer,revision:moderation.membershipRevision});
  assert.deepEqual(await friend(album,undefined,404),unavailable);
  assert.deepEqual(await friend(album+'?before='+first.nextBefore,undefined,404),unavailable);
  assert.throws(()=>store.friendPostImage(viewer,String(posts[12].id),'1'),{code:'unknown_post_image'});
  assert.equal((await author(album)).photos.length,13);
});

test('feed likes are idempotent, private to the current audience and durable',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-feed-likes-'));
  const file=path.join(dir,'social.sqlite');
  let store,server,base;
  async function start(){
    store=new SocialStore(file);
    server=createServer(store).listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    store?.db.close();
    store=undefined;
  }
  t.after(async()=>{
    await stop();
    await fs.rm(dir,{recursive:true,force:true});
  });
  await start();
  const author=client(()=>base),first=client(()=>base),second=client(()=>base);
  const password='fixture feed likes';
  const owner='likes_owner',viewer='likes_first',friend='likes_second';
  for(const [session,number] of [[author,owner],[first,viewer],[second,friend]])
    await session('/register',{number,password,displayName:number});
  const connect=async (session,number)=>{
    const {request}=await author('/friend-requests',{number});
    return (await session('/friend-requests/'+request.id+'/accept',{})).conversation.id;
  };
  const direct=await connect(first,viewer);
  const {post}=await author('/friend-feed',{expectedAccount:owner,text:'合成动态',clientId:'likes_fixture'});
  const endpoint='/friend-feed/'+post.id+'/like';
  const setLike=(session,expectedAccount,active,status=200)=>session(endpoint,{expectedAccount,active},status);
  const summary=async session=>(await session('/friend-feed')).posts.find(row=>row.id===post.id)?.likes;
  const unknown=await setLike(second,friend,true,404);
  assert.equal(await summary(second),undefined);
  assert.deepEqual(unknown,await second('/friend-feed/987654321/like',{expectedAccount:friend,active:true},404));
  await setLike(first,friend,true,409);
  await setLike(first,viewer,'true',400);
  const repeats=await Promise.all([setLike(first,viewer,true),setLike(first,viewer,true)]);
  for(const reply of repeats)assert.deepEqual(reply.likes,{count:1,mine:true});
  await connect(second,friend);
  assert.deepEqual(await summary(second),{count:1,mine:false});
  await setLike(second,friend,true);
  assert.deepEqual(await summary(author),{count:2,mine:false});
  await first('/logout',{});
  await stop();
  await start();
  await first('/login',{number:viewer,password});
  assert.deepEqual(await summary(first),{count:2,mine:true});
  for(const reply of await Promise.all([setLike(first,viewer,false),setLike(first,viewer,false)]))
    assert.deepEqual(reply.likes,{count:1,mine:false});
  await setLike(first,viewer,true);
  const {moderation}=await author('/conversations/'+direct+'/messages?removedAfter=latest');
  await author('/conversations/'+direct+'/remove-friend',{
    expectedAccount:owner,number:viewer,revision:moderation.membershipRevision,
  });
  assert.equal(await summary(first),undefined);
  assert.deepEqual(await setLike(first,viewer,true,404),unknown);
  assert.deepEqual(await setLike(first,viewer,false,404),unknown);
  assert.deepEqual(await summary(author),{count:1,mine:false});
  assert.deepEqual(await summary(second),{count:1,mine:true});
  await author('/friend-feed/'+post.id+'/delete',{expectedAccount:owner});
  assert.deepEqual(await setLike(second,friend,true,404),unknown);
  assert.equal(store.one('SELECT count(*) AS n FROM friend_post_likes WHERE post=?',post.id).n,0);
});

test('authorized AI direct messages are isolated, durable and idempotent across two accounts',async t=>{
  const {createServer:mockServer}=require('node:http');
  const {createDeepSeekProvider}=require('./ai-deepseek.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-ai-direct-'));
  const filename=path.join(dir,'social.sqlite');
  const key='synthetic-deepseek-key';
  const calls=[];
  const arrived=Promise.withResolvers(),release=Promise.withResolvers(),upstreamClosed=Promise.withResolvers();
  const cloud=mockServer(async (req,res)=>{
    assert.equal(req.url,'/chat/completions');
    assert.equal(req.headers.authorization,'Bearer '+key);
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    calls.push(body);
    const text=body.messages.at(-1).content;
    if(text==='合成慢请求'){
      res.once('close',upstreamClosed.resolve);
      arrived.resolve();
      await release.promise;
    }
    res.writeHead(text==='合成失败'?503:200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'鲸鱼娘收到了 '+text}}]}));
  }).listen(0,'127.0.0.1');
  await once(cloud,'listening');
  let store,server,base;
  const stop=async()=>{
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    store?.db.close();
    store=null;
  };
  t.after(async()=>{
    await stop();
    await new Promise(resolve=>cloud.close(resolve));
    await fs.rm(dir,{recursive:true,force:true});
  });
  async function start(configured=true){
    store=new SocialStore(filename);
    const aiProvider=configured?createDeepSeekProvider(key,{fetchImpl:(url,init)=>{
      assert.equal(url,'https://api.deepseek.com/chat/completions');
      return fetch('http://127.0.0.1:'+cloud.address().port+'/chat/completions',init);
    }}):undefined;
    server=createServer(store,{aiProvider}).listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  await start();
  const a=client(()=>base),b=client(()=>base);
  const password='fixture pass';
  for(const [session,number] of [[a,'studio_a'],[b,'studio_b']])await session('/register',{number,password,displayName:'合成同名'});
  const guests=await client(()=>base)('/ai-contacts',undefined,401);
  assert.equal(guests.error.code,'login_required');
  const {contacts:[bot]}=await a('/ai-contacts');
  assert.deepEqual(bot,{number:'arcade_whale',displayName:'鲸鱼娘',kind:'ai'});
  await client(()=>base)('/login',{number:bot.number,password},401);
  const connect=(session,account,consent=true,status=200)=>session('/ai-contacts/start',{
    number:bot.number,expectedAccount:account,allowCloud:consent,
  },status);
  await connect(a,'studio_a',false,403);
  await connect(b,'studio_a',true,403);
  assert.deepEqual((await a('/conversations')).conversations,[]);
  const privateA=(await connect(a,'studio_a')).conversation.id;
  const privateB=(await connect(b,'studio_b')).conversation.id;
  assert.notEqual(privateA,privateB);
  assert.equal((await connect(a,'studio_a')).conversation.id,privateA);
  const pathFor=id=>'/conversations/'+id+'/messages';
  const body=(clientId,text,aiConsentRevision=0)=>({clientId,text,aiConsentRevision});
  const consent=(id)=>'/conversations/'+id+'/ai-consent';
  await b(pathFor(privateA),undefined,404);
  await b(pathFor(privateA),body('wrong_chat','合成越权'),404);
  assert.equal((await a('/friend-requests',{number:bot.number,expectedAccount:'studio_a'})).conversation.id,privateA);
  await a('/groups',{title:'不可邀请 AI',memberNumbers:[bot.number]},403);
  const accounts=await a('/friend-requests',{number:'studio_b'});
  const pair=(await b('/friend-requests/'+accounts.request.id+'/accept',{})).conversation.id;
  await a(pathFor(pair),body('human_a1','人际私聊哨兵'));
  assert.equal(calls.length,0);
  const first=body('private_a1','甲的蓝纸鹤');
  const sent=await a(pathFor(privateA),first);
  const repeated=await a(pathFor(privateA),first);
  assert.equal(repeated.message.id,sent.message.id);
  assert.equal(sent.message.aiReply,'answered');
  assert.deepEqual(sent.reply.sender,bot);
  assert.equal(sent.reply.conversationId,privateA);
  assert.equal(calls.length,1);
  const second=await b(pathFor(privateB),body('private_a1','乙的红风筝'));
  assert.deepEqual(second.reply.sender,bot);
  assert.deepEqual(calls[1].messages.slice(1),[{role:'user',content:'乙的红风筝'}]);
  await a(pathFor(privateA),body('private_a2','甲的后续'));
  assert.deepEqual(calls[2].messages.slice(1).map(row=>row.content),['甲的蓝纸鹤','鲸鱼娘收到了 甲的蓝纸鹤','甲的后续']);
  assert(calls.every(row=>row.model==='deepseek-flash'&&row.tool_choice==='none'&&!row.tools&&row.messages[0].content.includes('鲸鱼娘')));
  const failed=body('private_a3','合成失败');
  const failure=await a(pathFor(privateA),failed);
  assert.equal(failure.message.aiReply,'failed');
  assert.equal(failure.reply,undefined);
  assert.equal((await a(pathFor(privateA),failed)).message.id,failure.message.id);
  assert.equal(calls.length,4);
  await a(pathFor(privateA)+'/'+sent.reply.id+'/report',{reason:'合成举报'});
  const slow=body('private_a4','合成慢请求');
  const pending=a(pathFor(privateA),slow);
  try{
    await arrived.promise;
    assert.equal((await a(pathFor(privateA),slow)).message.aiReply,'pending');
    assert.equal((await a(pathFor(privateA),body('private_a5','忙时这一条没有保存'),429)).error.code,'ai_busy');
    assert.equal(calls.length,5);
    await b(consent(privateA),{expectedAccount:'studio_b',allowCloud:false,revision:0},404);
    const disabled=await a(consent(privateA),{expectedAccount:'studio_a',allowCloud:false,revision:0});
    assert.deepEqual(disabled.conversation.cloudChat,{enabled:false,revision:1});
    await upstreamClosed.promise;
  }finally{release.resolve();}
  const abandoned=await pending;
  assert.equal(abandoned.message.aiReply,'failed');
  assert.equal(abandoned.reply,undefined);
  assert.equal((await a(pathFor(privateA),slow)).message.id,abandoned.message.id);
  assert.equal((await connect(a,'studio_a')).conversation.cloudChat.enabled,false);
  assert.equal((await a(pathFor(privateA),body('private_a6','关闭时的文字',1),409)).error.code,'ai_cloud_off');
  assert.equal((await a(consent(privateA),{expectedAccount:'studio_a',allowCloud:true,revision:0},409)).error.code,'ai_consent_changed');
  assert.equal((await b('/conversations/'+privateB)).conversation.cloudChat.enabled,true);
  assert.equal(calls.length,5);
  // Simulate a process ending after it admitted a turn but before it finished.
  const interrupted=store.send('studio_b',privateB,body('private_b2','合成中断'));
  store.run("INSERT INTO ai_direct_turns VALUES(?,?,'pending',?)",interrupted.id,privateB,Date.now());
  await stop();
  await start(false);
  assert.deepEqual((await b('/ai-contacts')).contacts,[]);
  assert.deepEqual((await a('/conversations/'+privateA)).conversation.cloudChat,{enabled:false,revision:1});
  assert.equal((await b(pathFor(privateB))).messages.at(-1).aiReply,'failed');
  assert.equal((await a(pathFor(privateA))).messages.find(row=>row.id===failure.message.id).aiReply,'failed');
  assert.equal((await b(pathFor(privateB),body('private_b3','本机未连接云'))).message.aiReply,'failed');
  await b(pathFor(pair),body('human_b1','停用云以后仍可真人私聊'));
  assert.equal(calls.length,5);
  await stop();
  await start();
  const enabled=await a(consent(privateA),{expectedAccount:'studio_a',allowCloud:true,revision:1});
  assert.deepEqual(enabled.conversation.cloudChat,{enabled:true,revision:2});
  assert.equal((await a(pathFor(privateA),body('private_a6','关闭时的文字',1),409)).error.code,'ai_consent_changed');
  assert.equal((await a(pathFor(privateA),{text:'没有版本的旧窗口',clientId:'private_old'},409)).error.code,'ai_consent_changed');
  assert.equal(calls.length,5);
  await a(pathFor(privateA),body('private_a7','恢复后明确发送',2));
  assert.deepEqual(calls[5].messages.slice(1),[{role:'user',content:'恢复后明确发送'}]);
});

test('real HTTP accounts, durable sessions, friendships, groups, retries and moderation',async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'arcade-social-'));
  const db = path.join(dir,'synthetic.sqlite');
  let server,base;
  async function start() {
    server = fork(path.join(__dirname,'main.cjs'),[],{env:{
      SystemRoot:process.env.SystemRoot || '',PATH:process.env.PATH || '',
      SOCIAL_HOST:'127.0.0.1',SOCIAL_PORT:'0',SOCIAL_DB:db
    },stdio:['ignore','ignore','inherit','ipc']});
    const child = server;
    const ready = await new Promise((resolve,reject) => {
      const stopped = code => reject(new Error('Server exited before readiness: '+code));
      child.once('exit',stopped);
      child.once('error',reject);
      child.once('message',m => { child.off('exit',stopped); resolve(m); });
    });
    base = 'http://127.0.0.1:'+ready.port;
  }
  async function stop() {
    if (!server || server.exitCode !== null || server.signalCode) return;
    const done = once(server,'exit');
    server.kill();
    await done;
  }
  t.after(async () => { await stop(); await fs.rm(dir,{recursive:true,force:true}); });
  await start();
  const A = client(() => base), B = client(() => base), C = client(() => base), D = client(() => base);
  const password = 'synthetic pass only';
  const reg = (account,displayName) => ({number:account,password,displayName});
  await A('/register',reg('ALPHA','同名'));
  await B('/register',reg('bravo','同名'));
  await C('/register',reg('charlie','丙'));
  await D('/register',reg('delta','丁'));
  await client(() => base)('/register',reg('Alpha','另一个人'),409);
  await client(() => base)('/me',undefined,401);
  assert.equal((await A('/users?number=BRAVO')).user.displayName,'同名');
  assert.equal((await A('/me')).user.number,'alpha');
  assert.equal((await B('/me')).user.number,'bravo');
  await A('/direct',{number:'bravo'},403);
  const req = (await A('/friend-requests',{number:'bravo'})).request;
  assert.equal((await A('/friend-requests',{number:'BRAVO'})).request.id,req.id);
  await B('/friend-requests',{number:'alpha'},409);
  await A('/friend-requests/'+req.id+'/accept',{},404);
  assert.equal((await B('/friend-requests')).incoming[0].id,req.id);
  const direct = (await B('/friend-requests/'+req.id+'/accept',{})).conversation;
  assert.equal((await A('/direct',{number:'bravo'})).conversation.id,direct.id);
  assert.equal((await A('/friends')).friends[0].number,'bravo');
  await C('/conversations/'+direct.id,undefined,404);
  const dm = '/conversations/'+direct.id+'/messages';
  const msg = {text:'你好，乙',clientId:'alpha_msg_1'};
  const pair = await Promise.all([A(dm,msg),A(dm,msg)]);
  assert.equal(pair[0].message.id,pair[1].message.id);
  await A(dm,{...msg,text:'另一条'},409);
  assert.deepEqual((await B(dm)).messages.map(m => m.text),['你好，乙']);
  const reply = (await B(dm,{text:'收到，甲',clientId:'bravo_msg_1'})).message;
  assert.equal((await A(dm+'?after='+pair[0].message.id)).messages[0].id,reply.id);
  assert.equal((await A(dm+'?before='+reply.id)).messages.length,1);
  await A(dm+'?after=0&before=1',undefined,400);
  const group = (await A('/groups',{title:'合成小组',memberNumbers:['bravo']})).conversation;
  const groupPath = '/groups/'+group.id, chat = '/conversations/'+group.id, feed = chat+'/messages';
  const first = (await A(feed,{text:'入群前',clientId:'pre_join_1'})).message.id;
  await C(feed,undefined,404);
  await C(feed,{text:'越权',clientId:'not_member'},404);
  await C(feed+'/'+first+'/report',{reason:'越权'},404);
  const reqC = (await B('/friend-requests',{number:'charlie'})).request;
  await C('/friend-requests/'+reqC.id+'/accept',{});
  await B(groupPath+'/members',{memberNumbers:['charlie','delta']},403);
  assert.equal((await B(chat)).conversation.members.length,2);
  await B(groupPath+'/members',{memberNumbers:['charlie']});
  assert.deepEqual((await C(feed)).messages,[]);
  assert.equal((await C(chat)).conversation.lastMessage,null);
  await C(feed+'/'+first+'/report',{reason:'无历史权限'},404);
  const posted = (await C(feed,{text:'大家好',clientId:'c_group_1'})).message;
  assert.equal((await B(feed+'?after='+first)).messages[0].sender.number,'charlie');
  const flag = feed+'/'+posted.id+'/report';
  const report = (await B(flag,{reason:'合成测试'})).report;
  assert.equal((await B(flag,{reason:'再次提交'})).report.id,report.id);
  await B(groupPath+'/remove',{number:'charlie'},403);
  await A(groupPath+'/remove',{number:'charlie'});
  await C(feed,undefined,404);
  await B(groupPath+'/members',{memberNumbers:['charlie']});
  assert.deepEqual((await C(feed)).messages,[]);
  await C(groupPath+'/leave',{});
  await C(chat,undefined,404);
  await A(groupPath+'/leave',{},403);

  const source=await fs.readFile(path.join(__dirname,'../client/app.js'));
  const build=createHash('sha256').update(source).digest('hex');
  const shell=await fetch(base+'/');
  assert.equal(shell.headers.get('cache-control'),'no-store');
  const release=(await shell.text()).match(/data-friends-release="([a-f0-9]{64})"/u)[1];
  const pinned=await fetch(base+'/_friends/'+release+'/app.js');
  assert.equal(pinned.headers.get('cache-control'),'public, max-age=31536000, immutable');
  const served=await pinned.text();
  const legacy=await fetch(base+'/app.js');
  assert.equal(legacy.headers.get('cache-control'),'no-store');
  assert.match(await legacy.text(),/friends-reload/u);
  assert.equal((await fetch(base+'/_friends/'+'0'.repeat(64)+'/app.js')).status,404);
  assert.equal(served,'const servedClientBuild = "'+build+'";\n'+source.toString('utf8'));
  await client(()=>base)('/feedback',undefined,401);
  const input={clientId:'trial_feedback_1',expectedAccount:'alpha',clientBuild:build,text:' 合成体验建议 '};
  await A('/feedback',{...input,clientType:'store'},400);
  await A('/feedback',{...input,clientBuild:'stale'},409);
  await A('/feedback',{...input,desktopVersion:'65536.0.0.0'},400);
  await A('/feedback',{...input,desktopVersion:null,clientBuild:'stale'},400);
  await B('/feedback',input,409);
  const [sent,retry]=await Promise.all([A('/feedback',input),A('/feedback',input)]);
  const feedback=sent.feedback;
  assert.deepEqual(retry.feedback,feedback);
  assert.deepEqual(Object.keys(feedback),['id','text','createdAt','clientType','clientBuild','desktopVersion']);
  assert.equal(feedback.text,'合成体验建议');
  assert.equal(feedback.clientBuild,build);
  assert.equal(feedback.clientType,'web');
  assert.equal(feedback.desktopVersion,null);
  await A('/feedback',{...input,text:'different'},409);
  assert.deepEqual(await B('/feedback'),{account:'bravo',feedback:[]});
  const bFeedback=(await B('/feedback',{...input,expectedAccount:'bravo',text:'乙的测试记录'})).feedback;
  assert.notEqual(bFeedback.id,feedback.id);

  await stop();
  const preUpgrade=new DatabaseSync(db);
  preUpgrade.exec('DROP TABLE feedback_desktop_versions');
  preUpgrade.close();
  await start();
  assert.equal((await B('/me')).user.number,'bravo');
  assert.deepEqual((await B(dm)).messages.map(m => m.text),['你好，乙','收到，甲']);
  assert.equal((await A('/conversations')).conversations.length,2);
  assert.deepEqual((await B(chat)).conversation.members.map(m => m.number),['alpha','bravo']);
  assert.equal((await A(dm,msg)).message.id,pair[0].message.id);
  const noReply={replyText:null,retestVersion:null,repliedAt:null};
  assert.deepEqual((await A('/feedback')).feedback,[{...feedback,...noReply}]);
  assert.deepEqual((await B('/feedback')).feedback,[{...bFeedback,...noReply}]);
  assert.deepEqual((await A('/feedback',{...input,clientBuild:'previous-build-after-reload'})).feedback,feedback);
  assert.deepEqual((await A('/feedback',{...input,clientBuild:null})).feedback,feedback);
  const unknownInput={...input,clientId:'legacy_pending_feedback',clientBuild:null};
  await A('/feedback',{...unknownInput,desktopVersion:'1.0.13.0'},400);
  const {feedback:unknown}=await A('/feedback',unknownInput);
  assert.equal(unknown.clientType,'unknown');
  assert.equal(unknown.clientBuild,null);
  assert.equal(unknown.desktopVersion,null);
  assert.deepEqual((await A('/feedback',unknownInput)).feedback,unknown);
  const operator = new SocialStore(db);
  try {
    const own=moderate(operator,'feedback');
    assert.deepEqual(new Set(own.map(row=>row.id)),new Set([feedback.id,bFeedback.id,unknown.id]));
    assert.equal(own.find(row=>row.id===unknown.id).clientBuild,null);
    assert(own.every(row=>!Object.hasOwn(row,'account')));
    const reply=moderate(operator,'feedback-reply',feedback.id,'已修复，请重新打开意见反馈。','1.0.16.0');
    assert.deepEqual(moderate(operator,'feedback-reply',feedback.id,'已修复，请重新打开意见反馈。','1.0.16.0'),reply);
    assert.equal((await A('/feedback')).feedback.find(row=>row.id===feedback.id).replyText,reply.replyText);
    assert.deepEqual((await B('/feedback')).feedback,[{...bFeedback,...noReply}]);
    assert.deepEqual((await A('/feedback',input)).feedback,feedback);
    assert.deepEqual(moderate(operator,'list').map(r => r.reportedText),['大家好']);
    assert.equal(moderate(operator,'remove',report.id).status,'removed');
    assert.equal(moderate(operator,'list').length,0);
  } finally { operator.db.close(); }
  assert.equal((await A(feed)).messages.at(-1).text,'[已移除]');
  const delta=await A(feed+'?after='+posted.id+'&removedAfter=0');
  assert.deepEqual(delta.messages,[]);
  assert.deepEqual(delta.moderation.removedIds,[posted.id]);
  assert.deepEqual((await A(feed+'?removedAfter='+delta.moderation.cursor)).moderation.removedIds,[]);
  await C(feed+'?removedAfter=0',undefined,404);
  assert.equal((await B(flag,{reason:'重试领取原回执'})).report.id,report.id);
  await A(flag,{reason:'已移除内容不接受新举报'},404);
  assert.equal((await B(chat)).conversation.lastMessage.removed,true);
  await B('/logout',{});
  await B('/me',undefined,401);
  const freshB = client(() => base);
  await freshB('/login',{number:'BRAVO',password:'bad synthetic password'},401);
  await freshB('/login',{number:'BRAVO',password});
  assert.equal((await freshB(dm)).messages.at(-1).id,reply.id);
  const denied = await fetch(base+'/api/v1/login',{method:'POST',headers:{Origin:'https://unrelated.invalid','Content-Type':'application/json'},body:'{}'});
  assert.equal(denied.status,403);
  assert.equal((await fetch(base+'/server/schema.sql')).status,404);
});

test('removal events page separately, remain idempotent and obey the current membership history floor',()=>{
  const store=new SocialStore(':memory:');
  try {
    for(const account of ['host','first','later'])store.register(account,account,'human','fixture');
    for(const account of ['first','later'])store.decide(account,store.request('host',account).id,true);
    const group=store.createGroup('host','QA',['first']);
    const send=index=>store.send('host',group.id,{clientId:'fixture-'+index,text:'body '+index});
    const page=(account,query)=>store.historyPage(account,group.id,new URLSearchParams(query));
    const rows=Array.from({length:101},(_,index)=>send(index));
    const snapshot=page('first','removedAfter=latest');
    assert.equal(snapshot.moderation.cursor,0);
    assert.equal(snapshot.messages.length,50);
    store.addMembers('host',group.id,['later']);
    const newRow=send(101);
    for(const row of [...rows,newRow]) {
      const report=store.report('first',group.id,row.id,'fixture');
      moderate(store,'remove',report.id);
      moderate(store,'remove',report.id);
    }
    const a=page('first','after='+newRow.id+'&removedAfter=0');
    assert.deepEqual(a.messages,[]);
    assert.deepEqual(a.moderation.removedIds,rows.slice(0,100).map(row=>row.id));
    const b=page('first','before='+rows[2].id+'&removedAfter='+a.moderation.cursor);
    assert.deepEqual(b.messages.map(row=>[row.id,row.text]),rows.slice(0,2).map(row=>[row.id,'[已移除]']));
    assert.deepEqual(b.moderation.removedIds,[rows.at(-1).id,newRow.id]);
    const late=page('later','removedAfter=0');
    assert.deepEqual(late.moderation.removedIds,[newRow.id]);
    assert.equal(late.moderation.historyFloor,rows.at(-1).id);
    assert.deepEqual(page('first','removedAfter='+b.moderation.cursor).moderation.removedIds,[]);
    store.remove('host',group.id,'first',false);
    assert.throws(()=>page('first','removedAfter=0'),{status:404});
    assert.throws(()=>page('later','removedAfter=invalid'),{status:400});
  } finally {store.db.close();}
});

test('a quiet group rejoin changes the draft membership revision even at the same floor',()=>{
  const store=new SocialStore(':memory:');
  try {
    for(const account of ['host','guest'])store.register(account,account,'human','fixture');
    store.decide('guest',store.request('host','guest').id,true);
    const group=store.createGroup('host','Quiet group',['guest']);
    const moderation=()=>store.historyPage('guest',group.id,new URLSearchParams('removedAfter=latest')).moderation;
    // Simulate a membership created before this revision table was installed.
    store.run('DELETE FROM conversation_membership_revisions WHERE chat=? AND account=?',group.id,'guest');
    const before=moderation();
    assert.equal(moderation().membershipRevision,before.membershipRevision);
    store.remove('guest',group.id,'guest',true);
    assert.throws(moderation,{status:404});
    store.addMembers('host',group.id,['guest']);
    const after=moderation();
    assert.equal(after.historyFloor,before.historyFloor);
    assert.notEqual(after.membershipRevision,before.membershipRevision);
    assert.equal(moderation().membershipRevision,after.membershipRevision);
  } finally {store.db.close();}
});

test('AI adapter binds a distinct non-login identity and rechecks membership without a provider',() => {
  const s = new SocialStore(':memory:');
  try {
    s.register('human1','人一','human','fixture');
    s.register('human2','人二','human','fixture');
    provisionAi(s,'test_bot','实验 AI');
    const befriend = (a,b) => s.decide(b,s.request(a,b).id,true);
    befriend('human1','human2');
    befriend('human1','test_bot');
    const group = s.createGroup('human1','测试群',['human2','test_bot']);
    assert.throws(() => bindAi(s,'human1',group.id),e => e.status === 403);
    const humanChat = s.direct('human1','human2').id;
    assert.throws(() => bindAi(s,'test_bot',humanChat),e => e.status === 404);
    const ai = bindAi(s,'test_bot',group.id);
    const m = ai.send({text:'隔离适配器',clientId:'ai_test_1',sender:'human1',conversationId:humanChat});
    assert.equal(m.sender.kind,'ai');
    assert.equal(m.sender.number,'test_bot');
    assert.equal(m.conversationId,group.id);
    assert.equal(ai.readAfter()[0].id,m.id);
    assert.equal(ai.messageEventsAfter()[0].type,'social.message.created');
    assert.deepEqual(ai.messageEventsAfter(m.id),[]);
    s.remove('human1',group.id,'test_bot',false);
    assert.throws(() => ai.readAfter(),e => e.status === 404);
    assert.throws(() => ai.send({text:'已退群',clientId:'ai_test_2'}),e => e.status === 404);
  } finally { s.db.close(); }
});

test('configured production origin issues a Secure cookie for the HTTPS proxy and rejects mismatched host',async t => {
  const store = new SocialStore(':memory:');
  const server = createServer(store,{publicOrigin:'https://social.example.test'});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {const closed = once(server,'close'); server.close(); server.closeAllConnections(); await closed; store.db.close();});
  const options = {hostname:'127.0.0.1',port:server.address().port};
  function proxy(pathname,host,body) {
    return new Promise((resolve,reject) => {
      const req = require('node:http').request({...options,path:pathname,method:body ? 'POST' : 'GET',
        headers:{host,origin:'https://'+host,'Content-Type':'application/json'}},res => {
        res.resume();
        res.on('end',() => resolve(res));
      });
      req.on('error',reject);
      req.end(body && JSON.stringify(body));
    });
  }
  assert.equal((await proxy('/healthz','wrong.example.test')).statusCode,403);
  const response = await proxy('/api/v1/register','social.example.test',{number:'store1',displayName:'店',password:'synthetic password'});
  assert.equal(response.statusCode,200);
  assert.match(response.headers['set-cookie'][0],/; Secure/);
});

async function consentFixture(t, providers) {
  const store = new SocialStore(':memory:');
  const server = createServer(store,providers).listen(0,'127.0.0.1');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  await once(server,'listening');
  const base = ()=>'http://127.0.0.1:'+server.address().port;
  return async number=>{
    const session = client(base);
    await session('/register',{number,displayName:number,password:'synthetic consent password'});
    return session;
  };
}

test('legacy group page cannot approve Claude under a DeepSeek label',async t=>{
  const {createClaudeProvider}=require('./ai-claude.cjs');
  const calls=[];
  const claudeProvider=createClaudeProvider('synthetic-claude',{fetchImpl:async(url,request)=>{
    assert.equal(url,'https://api.anthropic.com/v1/messages');
    calls.push(JSON.parse(request.body).messages.at(-1).content);
    return Response.json({type:'message',role:'assistant',stop_reason:'end_turn',
      content:[{type:'text',text:'橘娘收到。'}]});
  }});
  const actor=await consentFixture(t,{claudeProvider});
  const owner=await actor('consent_owner'), member=await actor('consent_member');
  const {request}=await owner('/friend-requests',{number:'consent_member'});
  await member('/friend-requests/'+request.id+'/accept',{});
  const {conversation:{id}}=await owner('/groups',{title:'合成授权群',memberNumbers:['consent_member']});
  const route='/groups/'+id;
  const messages='/conversations/'+id+'/messages';
  const modern={'X-Social-Claude-UI':'1'};
  await owner(route+'/ai',{expectedAccount:'consent_owner',number:'arcade_ju',enabled:true},200,modern);

  // Old pages displayed the fallback label but submitted the server's provider value.
  const consent={expectedAccount:'consent_member',number:'arcade_ju',provider:'anthropic',enabled:true};
  assert.equal((await member(route+'/ai-consent',consent,409)).error.code,'claude_client_update');
  assert(!(await member(route+'/ai')).groupAi.joined.some(role=>role.number==='arcade_ju'));
  const match=role=>role.number==='arcade_ju';
  const visible=(await member(route+'/ai',undefined,200,modern)).groupAi.joined.find(match);
  assert.equal(visible.provider,'anthropic');
  assert.equal(visible.sharing,false);
  const message={clientId:'legacy_claude_1',mentionAccount:'arcade_ju',text:'橘娘，请帮我看一下。'};
  assert.equal((await member(messages,message,409)).error.code,'claude_client_update');
  assert.equal(calls.length,0);

  const {groupAi}=await member(route+'/ai-consent',consent,200,modern);
  assert.equal(groupAi.joined.find(match).provider,'anthropic');
  assert.equal(groupAi.joined.find(match).sharing,true);
  assert.equal((await owner(route+'/ai',undefined,200,modern)).groupAi.joined.find(match).sharing,false);
  assert.equal((await member(messages,message,409)).error.code,'claude_client_update');
  const sent=await member(messages,message,200,modern);
  assert.equal(sent.reply.sender.number,'arcade_ju');
  assert.deepEqual(calls,[message.text]);
});

test('legacy Dragon private chat can revoke in flight and restore only with explicit OpenAI consent',async t=>{
  const {createOpenAIGroupProvider}=require('./ai-openai.cjs');
  const arrived=Promise.withResolvers(), release=Promise.withResolvers();
  const calls=[];
  let lateSignal, lateReturned=false;
  const openaiProvider=createOpenAIGroupProvider('synthetic-openai',{fetchImpl:async(url,request)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const {input}=JSON.parse(request.body);
    calls.push(input);
    const held=input.at(-1).content==='这条生成期间要关掉';
    if(held){
      lateSignal=request.signal;
      arrived.resolve();
      // This upstream deliberately returns a valid reply even after cancellation.
      await release.promise;
      lateReturned=true;
    }
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',status:'completed',
      content:[{type:'output_text',text:held?'迟到的龙娘回复':'新一轮的龙娘回复'}]}]});
  }});
  const actor=await consentFixture(t,{openaiProvider});
  const a=await actor('dragon_consent');
  const {conversation:{id}}=await a('/ai-contacts/start',{
    expectedAccount:'dragon_consent',number:'arcade_dragon',provider:'openai',allowCloud:true,
  });
  const route='/conversations/'+id, messages=route+'/messages', setting=route+'/ai-consent';
  const old={clientId:'dragon_pending_1',text:'这条生成期间要关掉',aiConsentRevision:0};
  const pending=a(messages,old);
  try{
    await Promise.race([arrived.promise,pending.then(()=>assert.fail('The provider did not hold the original turn'))]);
    const saved=(await a(messages)).messages.at(-1);
    assert.equal(saved.aiReply,'pending');
    const {conversation}=await a(setting,{expectedAccount:'dragon_consent',revision:0,allowCloud:false});
    assert.deepEqual(conversation.cloudChat,{enabled:false,revision:1});
    assert(lateSignal.aborted);
  }finally{release.resolve();}
  const abandoned=await pending;
  assert(lateReturned);
  assert.equal(abandoned.message.aiReply,'failed');
  assert.equal(abandoned.reply,undefined);
  assert.deepEqual((await a(messages)).messages,[abandoned.message]);

  const resume={expectedAccount:'dragon_consent',revision:1,allowCloud:true};
  assert.equal((await a(setting,resume,409)).error.code,'ai_provider_confirmation');
  assert.equal((await a(setting,{...resume,provider:'deepseek'},409)).error.code,'ai_consent_changed');
  assert.equal((await a(setting,{...resume,provider:'openai',expectedAccount:'some_other_account'},403)).error.code,'ai_consent_required');
  assert.equal((await a(route)).conversation.cloudChat.enabled,false);
  assert.equal(calls.length,1);
  const displayed=(await a(route)).conversation;
  assert.equal(displayed.aiProvider,'openai');
  const {conversation:resumed}=await a(setting,{...resume,provider:displayed.aiProvider});
  assert.deepEqual(resumed.cloudChat,{enabled:true,revision:2});
  const fresh={clientId:'dragon_resumed_2',text:'恢复后只回答这条',aiConsentRevision:2};
  const sent=await a(messages,fresh);
  assert.equal(sent.reply.text,'新一轮的龙娘回复');
  assert.equal(sent.reply.sender.number,'arcade_dragon');
  assert.deepEqual(calls[1],[{role:'user',content:fresh.text}]);
  assert.deepEqual(await a(messages,old),abandoned);
  assert.deepEqual((await a(messages)).messages,[abandoned.message,sent.message,sent.reply]);
  assert.equal(calls.length,2);
});

test('own report receipts merge both kinds and keep authors and reported content private',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  });
  const base=()=> 'http://127.0.0.1:'+server.address().port;
  const a=client(base),b=client(base),mine='/reports/mine';
  const password='synthetic receipt fixture';
  await client(base)(mine,undefined,401);
  await a('/register',{number:'audit_alpha',displayName:'合成同名',password});
  await b('/register',{number:'audit_bravo',displayName:'合成同名',password});
  assert.deepEqual(await b(mine),{account:'audit_bravo',reports:[]});
  const {request}=await a('/friend-requests',{number:'audit_bravo'});
  const {conversation:direct}=await b('/friend-requests/'+request.id+'/accept',{});
  const {conversation:group}=await a('/groups',{title:'合成举报群',memberNumbers:['audit_bravo']});
  const groupMessages='/conversations/'+group.id+'/messages';
  const message=(await a(groupMessages,{text:'合成的被举报原文',clientId:'audit-message'})).message;
  const report=(await b(groupMessages+'/'+message.id+'/report',{reason:'乙自己填写的消息举报原因'})).report;
  const post=(await a('/friend-feed',{expectedAccount:'audit_alpha',text:'不应返回的动态原文',clientId:'audit-post'})).post;
  const feedReport=(await b('/friend-feed/'+post.id+'/report',{reason:'乙自己填写的动态举报原因'},200,
    {'X-Social-Account':'audit_bravo'})).report;
  const otherMessage=(await b(groupMessages,{text:'另一账号被举报的原文',clientId:'audit-other'})).message;
  const otherReport=(await a(groupMessages+'/'+otherMessage.id+'/report',{reason:'甲自己的举报原因'})).report;

  const receipt=(id,kind,status,reviewed,reason)=>({
    id,kind,status,created:'2025-01-01T10:00:00.000Z',reviewed,reason,
  });
  // Force equal timestamps across receipt kinds, including existing records.
  store.run('UPDATE reports SET created=?','2025-01-01T10:00:00.000Z');
  store.run('UPDATE friend_post_reports SET created=?','2025-01-01T10:00:00.000Z');
  const expected=[
    receipt(report.id,'message','open',null,'乙自己填写的消息举报原因'),
    receipt(feedReport.id,'friend_post','open',null,'乙自己填写的动态举报原因'),
  ].sort((left,right)=>left.id<right.id?1:-1);
  assert.deepEqual(await b(mine),{account:'audit_bravo',reports:expected});
  assert.deepEqual(await a(mine+'?account=audit_bravo'),{account:'audit_alpha',reports:[
    receipt(otherReport.id,'message','open',null,'甲自己的举报原因'),
  ]});
  // This cookie jar represents a browser whose other tab signs in again.
  await a('/login',{number:'audit_bravo',password});
  assert.deepEqual(await a(mine+'?account=audit_alpha'),{account:'audit_bravo',reports:expected});
  await b('/groups/'+group.id+'/leave',{});
  await b(groupMessages,undefined,404);
  moderate(store,'remove',report.id);
  moderate(store,'dismiss',feedReport.id);
  const processed=await b(mine);
  assert.equal(processed.account,'audit_bravo');
  for(const row of processed.reports){
    assert(!Number.isNaN(Date.parse(row.reviewed)));
    const original=expected.find(item=>item.id===row.id);
    assert.deepEqual(row,{...original,status:row.kind==='message'?'removed':'dismissed',reviewed:row.reviewed});
  }
  assert.deepEqual(processed.reports.map(row=>row.id),expected.map(row=>row.id));

  // Exercise the combined limit with real records from both stores.
  for(let index=0;index<50;index++){
    const sent=store.send('audit_alpha',direct.id,{clientId:'report-limit-'+index,text:'合成分页对照'});
    store.report('audit_bravo',direct.id,sent.id,'乙的新增原因');
  }
  const limited=await b(mine);
  assert.equal(limited.reports.length,50);
  assert(limited.reports.every(row=>row.reason==='乙的新增原因'));
  await b('/logout',{});
  await b(mine,undefined,401);
  t.diagnostic(JSON.stringify({route:'/api/v1/reports/mine',sameDisplayNames:true,sharedSessionAccountSwitch:true,retainedAfterLeaving:true,
    statuses:['open','removed','dismissed'],combinedLimit:limited.reports.length,unauthenticated:401}));
});

test('group cloud defaults and AI friendships preserve member permissions on upgrade',async t=>{
  const {AI_NUMBER,AI_DRAGON_NUMBER,AI_JU_NUMBER}=require('./ai-roles.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'arcade-social-cloud-defaults-'));
  const filename=path.join(dir,'social.sqlite');
  const image=await fs.readFile(path.join(__dirname,'../client/art/whale.png'));
  const wire={model:[],draw:[],search:[]};
  const aiProvider={provider:'deepseek',name:'鲸鱼娘',groupRoles:[{number:AI_NUMBER,name:'鲸鱼娘'}],
    async generate(context){wire.model.push(context);return '搭档已读到这条合成消息。';}};
  const drawingProvider={dailyLimit:12,async generate(brief,{reference}){
    wire.draw.push({brief,reference});
    return {bytes:image,mime:'image/png',width:image.readUInt32BE(16),height:image.readUInt32BE(20),
      digest:createHash('sha256').update(image).digest('hex')};
  }};
  const webSearchFetch=async url=>{
    assert.equal(new URL(url).hostname,'api.mwmbl.org');
    wire.search.push(String(url));
    return Response.json([]);
  };
  let store,server,base;
  async function stop(){
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    store?.db.close();
    store=null;
  }
  async function start(configured=true){
    await stop();
    store=new SocialStore(filename);
    server=createServer(store,configured?{aiProvider,drawingProvider,webSearchFetch}:{webSearchFetch})
      .listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  t.after(async()=>{await stop();await fs.rm(dir,{recursive:true,force:true});});
  await start();
  const a=client(()=>base), b=client(()=>base);
  const owner='cloud_host', guest='cloud_guest';
  for(const [request,number] of [[a,owner],[b,guest]])
    await request('/register',{number,password:'synthetic only',displayName:number});
  const pending=(await a('/friend-requests',{number:guest})).request;
  assert.equal((await b('/friend-requests')).incoming[0].id,pending.id);
  const humanDirect=(await b('/friend-requests/'+pending.id+'/accept',{})).conversation.id;
  async function room(title){
    const id=(await a('/groups',{title,memberNumbers:[guest]})).conversation.id;
    await a('/groups/'+id+'/ai',{number:AI_NUMBER,enabled:true,expectedAccount:owner});
    return id;
  }
  const existing=await room('已有群'), paused=await room('旧版搜索已关闭');
  store.run('INSERT INTO ai_web_search_settings VALUES(?,0,7)',paused);
  const historical=store.request(owner,AI_NUMBER);
  const aiToHuman=store.request(AI_DRAGON_NUMBER,guest);
  store.run('DROP TABLE ai_group_draw_pauses');
  await start();
  assert.equal(store.one('SELECT state FROM requests WHERE id=?',historical.id).state,'accepted');
  assert.equal(store.one('SELECT state FROM requests WHERE id=?',aiToHuman.id).state,'pending');
  assert((await a('/friends')).friends.some(friend=>friend.number===AI_NUMBER));
  assert(!(await a('/friend-requests')).outgoing.some(row=>row.id===historical.id));

  const direct=(await a('/direct',{number:AI_NUMBER})).conversation;
  assert.equal(direct.requiresAiCloudConsent,true);
  let nonce=0;
  const say=(request,id,text,extra={},status=200)=>request('/conversations/'+id+'/messages',
    {text,clientId:'cloud_default_'+(++nonce),...extra},status);
  await say(a,direct.id,'授权前私聊',{},409);
  await say(a,humanDirect,'只在真人私聊出现');
  assert.equal(wire.model.length,0);
  const open=(await a('/ai-contacts/start',{number:AI_NUMBER,provider:'deepseek',allowCloud:true,expectedAccount:owner})).conversation;
  assert.equal(open.id,direct.id);
  await say(a,direct.id,'直接说给搭档听',{aiConsentRevision:open.cloudChat.revision});
  assert.equal(wire.model.length,1);
  await a('/conversations/'+direct.id+'/ai-consent',
    {provider:'deepseek',allowCloud:false,expectedAccount:owner,revision:open.cloudChat.revision});
  assert.equal((await a('/ai-contacts/start',{number:AI_NUMBER,provider:'deepseek',allowCloud:true,expectedAccount:owner})).conversation.cloudChat.enabled,false);

  for(const number of [AI_DRAGON_NUMBER,AI_JU_NUMBER]){
    const added=(await a('/friend-requests',{number,expectedAccount:owner})).conversation;
    assert.equal(added.requiresAiCloudConsent,true);
    assert.equal((await a('/friend-requests',{number,expectedAccount:owner})).conversation.id,added.id);
    assert((await a('/friends')).friends.some(friend=>friend.number===number));
  }
  await b('/friend-requests',{number:AI_JU_NUMBER,expectedAccount:owner},403);
  assert(!(await b('/friends')).friends.some(friend=>friend.number===AI_JU_NUMBER));

  const fresh=await room('升级后创建');
  const view=async id=>(await b('/groups/'+id+'/ai')).groupAi.joined[0];
  const meta=async id=>(await b('/conversations')).conversations.find(c=>c.id===id);
  const consent=(id,enabled)=>b('/groups/'+id+'/ai-consent',
    {expectedAccount:guest,number:AI_NUMBER,provider:'deepseek',enabled});
  const addressed=(id,text)=>say(b,id,text,{mentionAccount:AI_NUMBER});
  for(const id of [existing,fresh]){
    assert.equal((await view(id)).drawing.enabled,true);
    assert.equal((await meta(id)).webSearch.enabled,true);
  }
  assert.equal((await meta(paused)).webSearch.enabled,false);
  await addressed(existing,'画一张雨夜的灯塔');
  assert.equal(wire.draw.length,0);
  await consent(existing,true);
  await addressed(existing,'稍后提醒我看看测试结果');
  assert.equal(wire.model.length,2);
  await addressed(existing,'帮我搜一下 Blender 官网');
  assert.equal(wire.search.length,1);
  await addressed(existing,'画一张雨夜的灯塔');
  assert.equal(wire.draw.length,1);
  assert.equal(wire.draw[0].reference,undefined);
  const received=(await a('/conversations/'+existing+'/messages')).messages;
  assert(received.some(message=>message.attachment?.drawing!==undefined && message.sender.number===AI_NUMBER));
  await consent(paused,true);
  await addressed(paused,'帮我搜一下 Blender 官网');
  assert.equal(wire.search.length,1);
  await consent(existing,false);
  await addressed(existing,'你能再说一句吗');
  await addressed(fresh,'你能再说一句吗');
  assert.equal(wire.model.length,2);
  await a('/groups/'+existing+'/ai-drawing',{expectedAccount:owner,number:AI_NUMBER,enabled:false});
  await start();
  assert.equal((await view(existing)).drawing.enabled,false);
  assert.equal((await view(fresh)).drawing.enabled,true);
  await consent(existing,true);
  await addressed(existing,'画一张雨夜的灯塔');
  assert.equal(wire.draw.length,1);
  await consent(fresh,true);
  assert.deepEqual((await b('/conversations/'+fresh+'/ai-voice')).voices,[]);
  await addressed(fresh,'搭档，你收到新群里的话了吗');
  await addressed(fresh,'画一张温室里的橙花');
  assert.equal(wire.draw.length,2);
  await start(false);
  assert.equal((await view(fresh)).configured,false);
  assert.equal((await view(fresh)).drawing.configured,false);
  await addressed(existing,'画一张雨夜的灯塔');
  assert.deepEqual([wire.model.length,wire.draw.length,wire.search.length],[3,2,1]);
});
