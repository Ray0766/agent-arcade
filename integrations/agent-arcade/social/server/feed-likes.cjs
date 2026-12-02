'use strict';

const {fail}=require('./store.cjs');

function feedLikeSummary(store,viewer,post){
  const {count,mine}=store.one(`SELECT count(*) AS count,coalesce(max(l.account=$viewer),0) AS mine
    FROM friend_post_likes l
    WHERE l.post=$post AND (
      l.account=$author OR
      ($shared=1 AND $kind='human' AND EXISTS (
        SELECT 1 FROM friend_chats WHERE first_user=min(l.account,$author) AND second_user=max(l.account,$author)
      )) OR
      ($shared=1 AND $kind='ai' AND EXISTS (
        SELECT 1 FROM ai_feed_follows WHERE account=l.account AND role=$author
      ))
    )`,{$viewer:viewer,$post:post.id,$author:post.author.number,$kind:post.author.kind,$shared:Number(post.audience!=='self')});
  return {count,mine:Boolean(mine)};
}

function changeFeedLike(store,viewer,id,body){
  const post=/^[1-9]\d*$/u.test(id)&&Number.isSafeInteger(Number(id))&&store.visibleFriendPost(viewer,Number(id));
  if(!post)fail(404,'unknown_post','这条动态已删除或不再可见');
  if(body.expectedAccount!==viewer)fail(409,'feed_session','账号已切换，请重新打开好友动态');
  if(store.user(viewer).kind!=='human')fail(403,'feed_human_only','请使用本人的好友账号点赞');
  if(typeof body.active!=='boolean')fail(400,'feed_like_request','请选择点赞或取消点赞');
  if(body.active)store.run('INSERT INTO friend_post_likes(post,account) VALUES(?,?) ON CONFLICT(post,account) DO NOTHING',post.id,viewer);
  else store.run('DELETE FROM friend_post_likes WHERE post=? AND account=?',post.id,viewer);
  return {account:viewer,postId:post.id,likes:feedLikeSummary(store,viewer,post)};
}

module.exports={feedLikeSummary,changeFeedLike};
