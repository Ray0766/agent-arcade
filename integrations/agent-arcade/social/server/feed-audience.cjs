'use strict';

// Older services only expose NULL (friends) and recognize owner-only.
// All other non-null markers fail closed when serving the same database.
const privatePostMarker='owner-only';
const groupPostMarker='contact-group';
function feedAudienceMarker(audience){
  if(audience==='group')return groupPostMarker;
  return audience==='self'?privatePostMarker:null;
}
function feedPostAudience(marker){
  if(marker===groupPostMarker)return 'group';
  return marker===privatePostMarker?'self':'friends';
}

// Callers have already scoped accessible authors by current friendship or AI follow.
function feedAudienceAllows(account,{post,owner,marker}){
  return `(${marker} IS NULL OR
    (${marker} IN ('${privatePostMarker}','${groupPostMarker}') AND ${owner}=${account}) OR
    (${marker}='${groupPostMarker}' AND EXISTS (
      SELECT 1 FROM friend_post_recipients s
      JOIN active_feed_friendships f ON f.account=s.account AND f.owner=${owner} AND f.revision=s.revision
      WHERE s.post=${post} AND s.account=${account}
    )))`;
}

// Likes and comments must continue to belong to a person in the post's audience.
function feedParticipantVisible(account,context){
  const {owner,kind}=context;
  return `(${feedAudienceAllows(account,context)} AND (${account}=${owner} OR
    (${kind}='human' AND EXISTS (SELECT 1 FROM friend_chats
      WHERE first_user=min(${account},${owner}) AND second_user=max(${account},${owner}))) OR
    (${kind}='ai' AND EXISTS (SELECT 1 FROM ai_feed_follows WHERE account=${account} AND role=${owner}))))`;
}
module.exports={privatePostMarker,groupPostMarker,feedAudienceMarker,feedPostAudience,feedAudienceAllows,feedParticipantVisible};
