'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SocialStore}=require('./store.cjs');

test('group portrait tiles require a current shared conversation',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const number of ['viewer','author','stranger'])store.register(number,number,'human','fixture');
  const direct=store.openDirect('viewer','author').id;
  const group=store.createGroup('viewer','河边集合',['author']).id;
  const {avatarRevision}=store.saveHumanAvatar('author',{mime:'image/png',bytes:Buffer.from('fixture')});
  const read=viewer=>store.humanAvatar(viewer,'author',avatarRevision);
  const member=chat=>store.conversation('viewer',chat).members.find(person=>person.number==='author');
  assert.equal(member(group).avatarRevision,avatarRevision);
  assert.throws(()=>read('stranger'),{code:'unknown_avatar'});
  store.removeFriend('viewer',direct,{expectedAccount:'viewer',number:'author',revision:store.access('viewer',direct).membershipRevision});
  assert.ok(read('viewer'));
  store.remove('viewer',group,'author',false);
  assert.equal(member(group),undefined);
  assert.equal(member(direct).avatarRevision,undefined);
  assert.throws(()=>read('viewer'),{code:'unknown_avatar'});
  assert.ok(read('author'));
});

test('only the group owner can change its avatar and only current members can read its current revision',t=>{
  const store=new SocialStore(':memory:');
  t.after(()=>store.db.close());
  for(const a of ['owner','guest','stranger'])store.register(a,a,'human','fixture');
  store.openDirect('owner','guest');
  const group=store.createGroup('owner','河边集合',['guest']).id;
  const file={mime:'image/png',bytes:Buffer.from('synthetic image fixture')};
  const save=a=>store.saveGroupAvatar(a,group,file).groupAvatarRevision;
  assert.throws(()=>save('guest'),{status:403});
  const first=save('owner'),second=save('owner');
  assert.equal(store.conversation('guest',group).groupAvatarRevision,second);
  assert.deepEqual(Buffer.from(store.groupAvatar('guest',group,second).bytes),file.bytes);
  assert.throws(()=>store.groupAvatar('guest',group,first),{status:404});
  assert.throws(()=>store.groupAvatar('stranger',group,second),{status:404});
  const clear=(account,revision)=>store.clearGroupAvatar(account,group,{expectedAccount:account,revision});
  assert.throws(()=>clear('guest',second),{status:403});
  assert.throws(()=>clear('owner',first),{status:409});
  store.remove('owner',group,'guest',false);
  assert.throws(()=>store.groupAvatar('guest',group,second),{status:404});
  clear('owner',second);
  assert.equal(store.conversation('owner',group).groupAvatarRevision,undefined);
  assert.throws(()=>store.groupAvatar('owner',group,second),{status:404});
});
