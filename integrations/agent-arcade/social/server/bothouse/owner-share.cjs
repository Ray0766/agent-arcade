'use strict';

const {number,fail}=require('../store.cjs');
const {active,issue,clearPair,pairCodeDigest}=require('./pairing.cjs');
const {ownerAppend}=require('./owner-append.cjs');

async function ownerShare(store,request,body){
  if(body.action==='append-preview'||body.action==='append-confirm')return ownerAppend(store,request,body);
  const account=number(body.account);
  const person=store.one("SELECT name FROM users WHERE number=? AND kind='human'",account);
  if(!person)fail(404,'unknown_account','请核对完整好友号，对方需要先注册。');
  const inventory=await request({action:'authority'});
  if(!inventory?.instance||!Array.isArray(inventory.projects))
    fail(409,'offline','无法读取本机角色，请检查好友服务的 Bothouse 连接。');
  const roles=inventory.projects.filter(p=>p.selectable&&/^bh_[a-f0-9]{21}$/.test(p.number));
  const {instance}=inventory;
  const link=active(store,account);
  if(body.action==='list')return {account,recipient:person.name,instance,paired:!!link,
    roles:roles.map(({id,number,displayName})=>({id,number,name:displayName}))};
  const selected=roles.filter(role=>role.number===body.number);
  if(instance!==body.instance||person.name!==body.recipient||selected.length!==1||
     selected[0].id!==body.id||selected[0].displayName!==body.name)
    fail(409,'selection','好友、实例或角色已变化，请重新核对。');
  if(body.action==='issue')
    return issue(store,request,account,{projects:[body.id]},body);
  if(!['withdraw-code','withdraw-role'].includes(body.action))fail(400,'action','请重新选择操作。');
  return store.transaction(()=>{
    const pending=store.one('SELECT digest,scope FROM bothouse_pair_codes WHERE account=? AND expires>?',account,Date.now());
    const same=scope=>scope?.instance===instance&&scope.projects?.length===1&&scope.projects[0]===body.id;
    if(body.action==='withdraw-code'){
      const scope=pending&&JSON.parse(pending.scope);
      if(!scope?.firstPairOnly||!same(scope)||typeof body.code!=='string'||!/^[a-f0-9]{32}$/.test(body.code)||
         pairCodeDigest(body.code)!==pending.digest)
        fail(409,'code_changed','本窗口生成的配对码已过期、已使用、已撤回或已被替换。');
      store.run('DELETE FROM bothouse_pair_codes WHERE account=? AND digest=?',account,pending.digest);
      return {withdrawn:'code'};
    }
    // The standard revoke also clears pending codes. Never touch a different grant.
    if(!pending&&same(active(store,account))){
      clearPair(store,account);
      return {withdrawn:'role'};
    }
    fail(409,'scope','没有可单独撤回的本次分享。多角色授权请使用本机 pair.cjs unshare。');
  });
}
module.exports={ownerShare};
