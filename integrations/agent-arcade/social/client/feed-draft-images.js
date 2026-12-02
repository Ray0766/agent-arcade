// One ordered snapshot per account and local draft epoch. The text draft
// keeps its own storage and points at a snapshot only by its opaque ID.
const database='arcade.feed.drafts';
const snapshots='images';

function openDatabase(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    let blocked=false;
    request.onupgradeneeded=()=>request.result.createObjectStore(snapshots);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{blocked=true;reject(Error('draft_storage'));};
    request.onsuccess=()=>{
      if(blocked)request.result.close();
      else resolve(request.result);
    };
  });
}

async function snapshot(key,mode,change){
  const db=await openDatabase();
  try{
    return await new Promise((resolve,reject)=>{
      const transaction=db.transaction(snapshots,mode),store=transaction.objectStore(snapshots);
      let result;
      transaction.oncomplete=()=>resolve(result);
      transaction.onabort=()=>reject(transaction.error??Error('draft_storage'));
      const read=store.get(key);
      read.onsuccess=()=>{
        try{result=change(store,read.result);}
        catch(error){reject(error);transaction.abort();}
      };
    });
  }finally{db.close();}
}

export function readDraftImages(key,id){
  return snapshot(key,'readonly',(_store,record)=>{
    if(record?.id!==id)return undefined;
    if(record.photos)return record.photos;
    return record.files?.map((file,index)=>({photoId:id+':'+index,file}));
  });
}

export function saveDraftImages(key,id,photos,current){
  return snapshot(key,'readwrite',store=>{
    // Check after taking the write transaction. A newer edit, discard or logout
    // may have superseded this request while IndexedDB was opening.
    if(!current())return false;
    store.put({id,photos},key);
    return true;
  });
}

export function removeDraftImages(key,id){
  return snapshot(key,'readwrite',(store,record)=>{
    if(record&&(id===undefined||record.id===id))store.delete(key);
  });
}
