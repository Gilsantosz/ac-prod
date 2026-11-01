export const SHARED_MACHINE_TOPOLOGY='producers-within-readers';
export function independentActors(manifest,profile){
 const topology=manifest.machineTopology||'distinct-producers';
 if(![SHARED_MACHINE_TOPOLOGY,'distinct-producers'].includes(topology))throw new Error('Unknown authenticated machine topology.');
 if(!Number.isInteger(profile.sessions)||profile.sessions<1||profile.sessions>200)throw new Error('Invalid independent machine count.');
 const readers=manifest.readers?.slice(0,profile.sessions)||[];
 if(readers.length!==profile.sessions)throw new Error('Not enough independent readers.');
 const producers=[];for(const kind of ['pcp','csv']){
  const count=profile[kind]??0;if(!Number.isInteger(count)||count<0)throw new Error('Invalid producer machine count.');
  const selected=manifest.producers?.[kind]?.actors?.slice(0,count)||[];if(selected.length!==count)throw new Error('Not enough '+kind+' producer machines.');producers.push(...selected);
 }
 const bindings=[...readers,...producers,manifest.observer];
 if(bindings.some(a=>!a?.credential||!a.sectorId))throw new Error('Each machine/observer requires a credential and selected sector.');
 if(new Set(readers.map(a=>a.credential)).size!==readers.length)throw new Error('Reader machines must be independent.');
 if(new Set(producers.map(a=>a.credential)).size!==producers.length)throw new Error('PCP and CSV uploaders must be different machines.');
 if(readers.some(a=>a.credential===manifest.observer.credential)||producers.some(a=>a.credential===manifest.observer.credential))throw new Error('The technical observer must have a separate identity.');
 if(topology===SHARED_MACHINE_TOPOLOGY){
  const byCredential=new Map(readers.map(a=>[a.credential,a]));
  for(const producer of producers){const reader=byCredential.get(producer.credential);if(!reader||reader.sectorId!==producer.sectorId)throw new Error('Every uploader must be one of the querying machines in the same selected sector.');}
  // One login per machine. Its reads and file upload use its own same session.
  return [...readers,manifest.observer];
 }
 const actors=[...readers,manifest.observer,...producers];
 if(new Set(actors.map(a=>a.credential)).size!==actors.length)throw new Error('Legacy reader, producer and observer credentials must be distinct.');
 return actors;
}
