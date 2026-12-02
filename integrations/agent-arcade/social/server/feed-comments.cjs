'use strict';

const {fail,string,feedAuthors,feedAuthorPosts,feedPostVisible}=require('./store.cjs');
const {feedParticipantVisible,feedAudienceMarker}=require('./feed-audience.cjs');

const validId=id=>/^[1-9]\d*$/u.test(id)&&Number.isSafeInteger(Number(id));
const friends=(a,b)=>`EXISTS (SELECT 1 FROM friend_chats WHERE first_user=min(${a},${b}) AND second_user=max(${a},${b}))`;
const visibleComment=(author,context={owner:'$owner',post:'$post',kind:'$kind',marker:'$marker'})=>
  `(${author}=$viewer OR ${author}=${context.owner} OR ${friends(author,'$viewer')})
  AND ${feedParticipantVisible(author,context)}`;

// Keep both the reader and the commenter inside the current post audience.
// Resolve the parent independently: a reader may see a reply but not its target.
function commentPage(store,viewer,post,before=null,limit=20,comment=null){
  if(before!==null&&!validId(before))fail(400,'feed_filter','评论分页无效');
  const rows=store.all(`SELECT c.id,c.body AS text,c.created AS createdAt,u.number,u.name AS displayName,
      r.comment AS reply, p.id AS targetId, pu.number AS targetNumber, pu.name AS targetName
    FROM friend_post_comments c JOIN users u ON u.number=c.author
    LEFT JOIN friend_post_comment_replies r ON r.comment=c.id
    LEFT JOIN friend_post_comments p ON p.id=r.target AND p.post=c.post AND ${visibleComment('p.author')}
    LEFT JOIN users pu ON pu.number=p.author
    WHERE c.post=$post AND ($before IS NULL OR c.id<$before)
      ${comment===null?'':'AND c.id=$comment'} AND ${visibleComment('c.author')}
    ORDER BY c.id DESC LIMIT $limit`,
    {$post:post.id,$owner:post.author.number,$kind:post.author.kind,$viewer:viewer,$marker:feedAudienceMarker(post.audience),
      $before:before===null?null:Number(before),...(comment!==null&&{$comment:comment}),$limit:limit+1});
  return {comments:rows.slice(0,limit).map(({id,text,createdAt,number,displayName,reply,targetId,targetNumber,targetName})=>({
      id,text,createdAt,author:{number,displayName},
      ...(reply!==null&&{replyTo:targetId===null?{unavailable:true}:{id:targetId,author:{number:targetNumber,displayName:targetName}}}),
    })),
    nextBefore:rows.length>limit?rows[limit-1].id:null};
}
function visibleCommentById(store,viewer,post,id){
  const comment=validId(id)&&commentPage(store,viewer,post,null,1,Number(id)).comments[0];
  if(!comment)fail(404,'unknown_comment','原评论已删除或不再可见');
  return comment;
}
function repliesToViewer(store,viewer,{before=null,reply=null,limit=20}){
  const audience={owner:'p.author',post:'p.id',kind:'u.kind',marker:'p.removed_at'};
  return store.all(`${feedAuthors}
    SELECT c.id,c.post AS postId,parent.id AS targetId,c.created AS createdAt,
      sender.number,sender.name AS displayName,substr(c.body,1,160) AS excerpt,length(c.body)>160 AS clipped
    ${feedAuthorPosts}
    JOIN friend_post_comments parent ON parent.post=p.id AND parent.author=$viewer
    JOIN friend_post_comment_replies r ON r.target=parent.id
    JOIN friend_post_comments c ON c.id=r.comment AND c.post=p.id
    JOIN users sender ON sender.number=c.author
    WHERE c.author<>$viewer AND ${feedPostVisible}
      AND ${visibleComment('parent.author',audience)} AND ${visibleComment('c.author',audience)}
      ${before===null?'':'AND c.id<$before'} ${reply===null?'':'AND c.id=$reply'}
    ORDER BY c.id DESC LIMIT $limit`,{$viewer:viewer,$includeOthers:1,$limit:limit,
    ...(before!==null&&{$before:before}),...(reply!==null&&{$reply:reply})});
}
function commentsToAuthor(store,viewer,{before=null,comment=null,limit=20}){
  const audience={owner:'p.author',post:'p.id',kind:"'human'",marker:'p.removed_at'};
  return store.all(`SELECT c.id,c.post AS postId,c.id AS targetId,c.created AS createdAt,
      sender.number,sender.name AS displayName,substr(c.body,1,160) AS excerpt,length(c.body)>160 AS clipped
    FROM friend_posts p
    JOIN friend_post_comments c ON c.post=p.id
    JOIN users sender ON sender.number=c.author
    WHERE p.author=$viewer AND c.author<>$viewer AND ${feedPostVisible}
      AND ${visibleComment('c.author',audience)}
      AND NOT EXISTS (SELECT 1 FROM friend_post_comment_replies r WHERE r.comment=c.id)
      ${before===null?'':'AND c.id<$before'} ${comment===null?'':'AND c.id=$comment'}
    ORDER BY c.id DESC LIMIT $limit`,{$viewer:viewer,$limit:limit,
    ...(before!==null&&{$before:before}),...(comment!==null&&{$comment:comment})});
}
function repliesInbox(store,viewer,params,includeComments=false){
  const before=params.get('before'),limit=20;
  if(before!==null&&!validId(before))fail(400,'feed_filter','评论收件分页无效');
  const page={before:before===null?null:Number(before),limit:limit+1};
  const rows=repliesToViewer(store,viewer,page);
  if(includeComments){
    rows.push(...commentsToAuthor(store,viewer,page));
    rows.sort((a,b)=>b.id-a.id);
  }
  return {
    account:viewer,
    [includeComments?'items':'replies']:rows.slice(0,limit).map(({id,targetId,createdAt,number,displayName,excerpt,clipped})=>({
      id,createdAt,author:{number,displayName},excerpt:excerpt+(clipped?'…':''),
      ...(includeComments&&{kind:id===targetId?'comment':'reply'}),
    })),
    nextBefore:rows.length>limit?rows[limit-1].id:null,
  };
}
function openInboxReply(store,viewer,id,includeComments=false){
  const entry=validId(id)&&(repliesToViewer(store,viewer,{reply:Number(id),limit:1})[0]??
    (includeComments?commentsToAuthor(store,viewer,{comment:Number(id),limit:1})[0]:undefined));
  const unavailable=()=>fail(404,'unknown_inbox_reply',includeComments?
    '这条评论或回复已删除或不再可见':'这条回复已删除或不再可见');
  if(!entry)unavailable();
  const post=store.readFriendPost(viewer,entry.postId);
  const target=visibleCommentById(store,viewer,post,entry.targetId);
  const comments=[];
  if(entry.id!==entry.targetId){
    const reply=visibleCommentById(store,viewer,post,entry.id);
    if(reply.replyTo?.id!==target.id)unavailable();
    comments.push(reply);
  }
  const older=commentPage(store,viewer,post,String(target.id));
  return {account:viewer,post,targetId:target.id,comments:[...comments,target,...older.comments],nextBefore:older.nextBefore};
}
function commentsRoute(store,viewer,id,method,params,body){
  const post=validId(id)&&store.visibleFriendPost(viewer,Number(id));
  if(!post)fail(404,'unknown_post','这条动态已删除或不再可见');
  if(method==='GET'){
    const comment=params.get('comment');
    return comment===null?{account:viewer,...commentPage(store,viewer,post,params.get('before'))}:
      {account:viewer,comment:visibleCommentById(store,viewer,post,comment)};
  }
  if(body.expectedAccount!==viewer)fail(409,'feed_session','账号已切换，请重新打开好友动态');
  if(store.user(viewer).kind!=='human')fail(403,'feed_human_only','请使用本人的好友账号评论');
  if(Object.keys(body).some(k=>!['clientId','text','expectedAccount','replyTo'].includes(k))||
     typeof body.clientId!=='string'||!/^[A-Za-z0-9_-]{8,100}$/u.test(body.clientId))
    fail(400,'comment_request','评论请求无效');
  const text=string(body.text,500,'评论');
  if(body.replyTo!==undefined&&(!Number.isSafeInteger(body.replyTo)||body.replyTo<1))
    fail(400,'comment_request','回复目标无效');
  const target=body.replyTo===undefined?null:visibleCommentById(store,viewer,post,body.replyTo).id;
  const existing=store.one(`SELECT c.id,c.body,r.comment AS reply,r.target FROM friend_post_comments c
    LEFT JOIN friend_post_comment_replies r ON r.comment=c.id WHERE c.post=? AND c.author=? AND c.nonce=?`,
    post.id,viewer,body.clientId);
  if(existing){
    if(existing.body!==text||existing.target!==target||(existing.reply!==null)!==(target!==null))
      fail(409,'comment_conflict','该编号已用于另一条评论');
    return {account:viewer,commentId:existing.id};
  }
  const commentId=store.run('INSERT INTO friend_post_comments(post,author,nonce,body,created) VALUES(?,?,?,?,?)',
    post.id,viewer,body.clientId,text,new Date().toISOString()).lastInsertRowid;
  if(target!==null)store.run('INSERT INTO friend_post_comment_replies(comment,target) VALUES(?,?)',commentId,target);
  return {account:viewer,commentId};
}
module.exports={commentPage,commentsRoute,repliesInbox,openInboxReply};
