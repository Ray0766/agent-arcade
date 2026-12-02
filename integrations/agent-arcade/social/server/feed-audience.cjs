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

function groupRecipient(account,{post,owner}){
  return `EXISTS (
      SELECT 1 FROM friend_post_recipients s
      JOIN active_feed_friendships f ON f.account=s.account AND f.owner=${owner} AND f.revision=s.revision
      WHERE s.post=${post} AND s.account=${account}
    )`;
}
// Callers have already scoped accessible authors by current friendship or AI follow.
function feedAudienceAllows(account,context){
  const {owner,marker}=context;
  return `(${marker} IS NULL OR
    (${marker} IN ('${privatePostMarker}','${groupPostMarker}') AND ${owner}=${account}) OR
    (${marker}='${groupPostMarker}' AND ${groupRecipient(account,context)}))`;
}

// Likes and comments must continue to belong to a person in the post's audience.
function feedParticipantVisible(account,context){
  const {owner,kind,marker,post}=context;
  // A narrowed post keeps prior interactions for its author. Apply the original
  // group revision and live friendship checks even when reading that history.
  const authorHistory=`(${marker}='${privatePostMarker}' AND ${owner}=$viewer AND EXISTS (
    SELECT 1 FROM friend_post_narrowings n WHERE n.post=${post} AND
      (n.original_audience='friends' OR ${groupRecipient(account,context)})))`;
  return `((${feedAudienceAllows(account,context)} OR ${authorHistory}) AND (${account}=${owner} OR
    (${kind}='human' AND EXISTS (SELECT 1 FROM friend_chats
      WHERE first_user=min(${account},${owner}) AND second_user=max(${account},${owner}))) OR
    (${kind}='ai' AND EXISTS (SELECT 1 FROM ai_feed_follows WHERE account=${account} AND role=${owner}))))`;
}
module.exports={privatePostMarker,groupPostMarker,feedAudienceMarker,feedPostAudience,feedAudienceAllows,feedParticipantVisible};
