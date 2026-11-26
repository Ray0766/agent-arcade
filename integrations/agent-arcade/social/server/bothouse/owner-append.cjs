'use strict';

const {createHash}=require('node:crypto');
const {number,fail}=require('../store.cjs');
const {active,shareProject}=require('./pairing.cjs');

const projectView=({id,number,displayName})=>({id,number,name:displayName||id});

function appendSnapshot(store,account,inventory,link){
  const person=store.one("SELECT name FROM users WHERE number=? AND kind='human'",account);
  if(!person)fail(404,'unknown_account','请核对完整好友号，对方需要先注册。');
  if(!inventory?.instance||!Array.isArray(inventory.projects))
    fail(409,'offline','无法读取本机角色，请检查好友服务的 Bothouse 连接。');
  if(!link?.projects?.length||!Array.isArray(link.projects)||link.identity!==undefined)
    fail(409,'append_scope','此好友没有可追加的项目授权。请在原管理处核对首次配对或身份绑定。');
  if(link.instance!==inventory.instance)
    fail(409,'append_scope','此好友的现有授权来自另一实例。请回到原 Bothouse 实例核对。');
  const projectsById=new Map(inventory.projects.map(role=>[role.id,role]));
  const existing=link.projects.map(id=>projectsById.has(id)?projectView(projectsById.get(id)):{id,name:id});
  const choices=inventory.projects
    .filter(role=>role.selectable&&/^bh_[a-f0-9]{21}$/.test(role.number)&&!link.projects.includes(role.id))
    .map(projectView);
  const pending=store.one('SELECT digest,expires FROM bothouse_pair_codes WHERE account=?',account);
  const recipient=person.name;
  const token=createHash('sha256').update(JSON.stringify([
    account,recipient,inventory.instance,link.revision,existing,pending,
  ])).digest('hex');
  return {account,recipient,instance:inventory.instance,existing,choices,token,
    pendingCode:Boolean(pending&&pending.expires>Date.now())};
}

async function ownerAppend(store,request,body){
  const account=number(body.account);
  if(body.action==='append-preview'){
    const inventory=await request({action:'authority'});
    return store.transaction(()=>appendSnapshot(store,account,inventory,active(store,account)));
  }
  let choice;
  const result=await shareProject(store,request,'share',account,body.id,({inventory,link})=>{
    const snapshot=appendSnapshot(store,account,inventory,link);
    const matches=snapshot.choices.filter(role=>role.id===body.id&&role.number===body.number&&role.name===body.name);
    if(snapshot.token!==body.token||matches.length!==1)
      fail(409,'append_changed','好友、已授权角色或待用码已变化。请重新核对后再确认。');
    choice=matches[0];
  });
  return {...result,role:choice};
}

module.exports={ownerAppend};
