'use strict';

// RFC 5545 §§3.1, 3.3.5, 3.3.11 and 3.6.1. Export one event without a duration.
const utc=value=>value.replace(/[-:]/gu,'').replace(/\.\d{3}Z$/u,'Z');
const escapeText=value=>value.replace(/[\\;,]/gu,'\\$&').replace(/\r\n|[\r\n]/gu,'\\n');

function foldLine(line){
  let folded='',length=0;
  for(const character of line){
    const size=Buffer.byteLength(character);
    if(length+size>75){folded+='\r\n ';length=1;}
    folded+=character;
    length+=size;
  }
  return folded;
}

function groupEventCalendar(chat,id,event){
  const local=new Intl.DateTimeFormat('zh-CN',{dateStyle:'long',timeStyle:'short',timeZone:event.timeZone})
    .format(new Date(event.startsAt));
  return [
    'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Agent Arcade//Friends Group Events//EN','BEGIN:VEVENT',
    'UID:group-event-'+chat+'-'+id+'@agent-arcade.local','DTSTAMP:'+utc(new Date().toISOString()),
    'DTSTART:'+utc(event.startsAt),'SEQUENCE:'+event.editRevision,'CLASS:PRIVATE',
    'SUMMARY:'+escapeText(event.title),'LOCATION:'+escapeText(event.location),
    'DESCRIPTION:'+escapeText('集合地时间 '+local+'（'+event.timeZone+'）'),
    'END:VEVENT','END:VCALENDAR','',
  ].map(foldLine).join('\r\n');
}

module.exports={groupEventCalendar};
