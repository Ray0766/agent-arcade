'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {SocialStore}=require('./store.cjs');

for(const kind of ['file','voice','video']){
  test(kind+' replies link only the selected visible group message inside the upload transaction',t=>{
    const store=new SocialStore(':memory:');
    t.after(()=>store.db.close());
    const owner='lin_xiao',sender='zhou_ning',reader='chen_yu';
    for(const [number,name] of [[owner,'林晓'],[sender,'周宁'],[reader,'陈屿']])store.register(number,name,'human','fixture');
    const direct=store.decide(sender,store.request(owner,sender).id,true).conversation.id;
    store.decide(reader,store.request(owner,reader).id,true);
    const group=store.createGroup(owner,'周日河边小队',[sender,reader]).id;
    const east=store.send(owner,group,{clientId:'east-gate',text:'从东门来吗？'}).id;
    const north=store.send(reader,group,{clientId:'north-gate',text:'请确认北门的位置。'}).id;
    const foreign=store.send(owner,direct,{clientId:'private-gate',text:'私聊里的问题'}).id;
    const bytes=Buffer.alloc(44+16000*2*.35);
    const digest=createHash('sha256').update(bytes).digest('hex');
    const input={bytes,digest,name:'北门入口',durationMs:350,width:16,height:16,mime:'video/webm'};
    function send(replyTo,clientId='reviewed-reply',chat=group,data=input){
      const revision=store.access(sender,chat).membershipRevision;
      return store.transaction(()=>{
        if(kind==='file')return store.sendFile(sender,chat,{...data,clientId},revision,replyTo);
        if(kind==='video')return store.sendVideo(sender,chat,{...data,clientId},revision,replyTo);
        return store.sendVoice(sender,chat,clientId,data,replyTo);
      });
    }
    function counts(){
      return ['messages','message_'+kind+'s','message_replies'].map(table=>store.one('SELECT count(*) AS n FROM '+table).n);
    }
    function denied(fn,code){
      const before=counts();
      assert.throws(fn,{code});
      assert.deepEqual(counts(),before);
    }
    denied(()=>send(foreign),'reply_unavailable');
    if(kind==='file'){
      const later=store.send(owner,direct,{clientId:'later-question',text:'南门另约'}).id;
      const reply=send(foreign,'private-reply',direct);
      assert.equal(store.withReplyPreviews(owner,direct,[reply])[0].quote.id,foreign);
      assert.equal(send(foreign,'private-reply',direct).id,reply.id);
      denied(()=>send(later,'private-reply',direct),'message_conflict');
      denied(()=>send(north,'other-chat',direct),'reply_unavailable');
      store.run('UPDATE messages SET removed=1 WHERE id=?',foreign);
      denied(()=>send(foreign,'removed-question',direct),'reply_unavailable');
      assert.deepEqual(store.withReplyPreviews(owner,direct,[reply])[0].quote,{unavailable:true});
    }else denied(()=>send(foreign,'private-reply',direct),'reply_target');
    const plain=send(null,'plain-upload');
    assert.equal(plain.attachment.type,kind);
    assert.equal(send(null,'plain-upload').id,plain.id);
    denied(()=>send(north,'plain-upload'),'message_conflict');
    store.db.exec("CREATE TEMP TRIGGER reject_link BEFORE INSERT ON message_replies BEGIN SELECT RAISE(ABORT,'fixture'); END");
    const before=counts();
    assert.throws(()=>send(north),/fixture/);
    assert.deepEqual(counts(),before);
    store.db.exec('DROP TRIGGER reject_link');
    const quoted=send(north);
    assert.equal(send(north).id,quoted.id);
    assert.deepEqual(counts(),before.map(n=>n+1));
    denied(()=>send(null),'message_conflict');
    denied(()=>send(east),'message_conflict');
    denied(()=>send(north,'reviewed-reply',group,{...input,digest:'changed'}),'message_conflict');
    function quote(){
      return store.withReplyPreviews(reader,group,store.history(reader,group,new URLSearchParams()))
        .find(row=>row.id===quoted.id).quote;
    }
    assert.equal(quote().id,north);
    store.run('UPDATE messages SET removed=1 WHERE id=?',north);
    assert.deepEqual(quote(),{unavailable:true});
    denied(()=>send(north),'reply_unavailable');
    denied(()=>send(north,'new-request'),'reply_unavailable');
    store.remove(owner,group,sender,false);
    denied(()=>send(east),'unknown_chat');
    store.addMembers(owner,group,[sender]);
    denied(()=>send(east),'reply_unavailable');
  });
}
