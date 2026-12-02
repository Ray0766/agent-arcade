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
