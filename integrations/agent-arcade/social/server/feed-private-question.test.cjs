'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {SocialStore}=require('./store.cjs');
const {createServer}=require('./http.cjs');

test('a private feed question resolves the exact post for its current viewer only in the original direct chat',async t=>{
  const store=new SocialStore(':memory:');
  const server=createServer(store).listen(0,'127.0.0.1');
  t.after(async()=>{await new Promise(done=>server.close(done));store.db.close();});
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/v1',cookies=new Map();
  async function api(account,url,body,status=200){
    const res=await fetch(base+url,{method:body?'POST':'GET',headers:{Cookie:cookies.get(account)||'',
      'X-Social-Account':account,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify(data));
    if(res.headers.has('set-cookie'))cookies.set(account,res.headers.get('set-cookie').split(';')[0]);
    return data;
  }
  const author='lin_xiao',reader='zhou_ning',other='lin_other';
  for(const [number,displayName] of [[author,'林晓'],[reader,'周宁'],[other,'林晓']])
    await api(number,'/register',{number,displayName,password:'fixture-private-question'});
  const friend=(a,b)=>store.decide(b,store.request(a,b).id,true).conversation.id;
  const direct=friend(reader,author),unrelated=friend(reader,other);
  const group=store.createGroup(reader,'散步小队',[author,other]).id;
  const publish=async(clientId,text)=>(await api(author,'/friend-feed',{expectedAccount:author,clientId,text})).post;
  const first=await publish('walk-first','河边散步，东桥出发');
  const caption='北门入口在水杉旁';
  const second=store.transaction(()=>store.publishFriendPost(author,{
    expectedAccount:author,clientId:'walk-second',text:'河边散步，北门小路',imageCaptions:[caption]
  },[{digest:'synthetic',mime:'image/png',bytes:Buffer.from('fixture')}]));
  const peek=(who,id,status)=>api(who,'/friend-feed/'+id+'/private-question?account='+who,undefined,status);
  const {chatId,membershipRevision}=await peek(reader,second.id);
  assert.equal(chatId,direct);
  assert.equal((await peek(reader,first.id)).postId,first.id);
  await peek(author,second.id,404);
  await peek(other,second.id,404);
  const route='/conversations/'+chatId;
  const history=async who=>(await api(who,route+'/messages')).messages;
  assert.deepEqual(await history(reader),[]);
  const question={expectedAccount:reader,membershipRevision,postId:second.id,
    clientId:'ask-north-route',text:'那条小路从哪边进去？'};
  for(const chat of [group,unrelated])
    await api(reader,'/conversations/'+chat+'/feed-questions',{...question,membershipRevision:store.access(reader,chat).membershipRevision},409);
  await api(reader,route+'/feed-questions',{...question,expectedAccount:author},409);
  const send=body=>api(reader,route+'/feed-questions',body);
  const [a,b]=await Promise.all([send(question),send(question)]);
  assert.equal(a.message.id,b.message.id);
  assert.equal(a.message.feedQuestion,true);
  await api(reader,route+'/feed-questions',{...question,postId:first.id},409);
  await api(reader,route+'/messages',{clientId:question.clientId,text:question.text},409);
  const [row]=await history(author);
  assert.equal(row.text,question.text);
  assert.equal((await history(reader)).length,1);
  assert(!JSON.stringify(row).includes(second.text));
  assert(!JSON.stringify(row).includes(caption));
  assert.equal(row.postId,undefined);
  const read=(who,chat,id,status)=>api(who,'/conversations/'+chat+'/messages/'+id+'/feed-post?account='+who,undefined,status);
  for(const who of [reader,author])assert.equal((await read(who,direct,row.id)).post.id,second.id);
  const otherDirect=friend(other,author);
  assert.equal((await peek(other,second.id)).chatId,otherDirect);
  await read(other,otherDirect,row.id,404);
  await read(other,unrelated,row.id,404);
  await read(reader,group,row.id,404);
  await api(author,'/friend-feed/'+second.id+'/make-private',{expectedAccount:author});
  await read(reader,direct,row.id,404);
  await api(reader,'/friend-feed/'+second.id+'/images/1?account='+reader,undefined,404);
  assert.equal((await read(author,direct,row.id)).post.images[0].caption,caption);
  assert.equal((await history(reader))[0].text,question.text);
  await api(reader,route+'/feed-questions',{...question,clientId:'ask-after-narrow'},404);
  const next=(await send({...question,postId:first.id,clientId:'ask-first-walk'})).message;
  await api(author,'/friend-feed/'+first.id+'/delete',{expectedAccount:author});
  await read(author,direct,next.id,404);
  await read(reader,direct,next.id,404);
  store.removeFriend(author,direct,{expectedAccount:author,number:reader,revision:store.access(author,direct).membershipRevision});
  await read(author,direct,row.id,404);
  await read(reader,direct,row.id,404);
});
