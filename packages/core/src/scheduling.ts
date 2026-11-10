import { localInput, localDateTimeToISO } from './time.ts';
import type { Settings } from './domain.ts';
export function nextAutomaticSlot(now:Date,settings:Pick<Settings,'timezone'|'scheduleStart'|'scheduleEnd'>):Date{
 const local=localInput(now.toISOString(),settings.timezone),time=local.slice(-5),start=settings.scheduleStart,end=settings.scheduleEnd;
 if(start===end||(start<end?(time>=start&&time<end):(time>=start||time<end)))return now;
 let day=local.slice(0,10);
 if(start<end&&time>=end){const next=new Date(day+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);day=next.toISOString().slice(0,10);}
 return new Date(localDateTimeToISO(`${day}T${start}`,settings.timezone));
}
