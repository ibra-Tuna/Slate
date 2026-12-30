/* Shared by the website and its GitHub Pages build. Only public releases
   with a Windows installer are eligible, including prereleases. */
(() => {
  'use strict';
  const slug='ibra-Tuna/Slate';
  const repo='https://github.com/'+slug;
  const endpoint='https://api.github.com/repos/'+slug+'/releases?per_page=30';
  const key='slate.windows.release.v1';
  const ttl=10*60*1000;
  const validTag=tag=>typeof tag==='string' && /^v?\d+\.\d+\.\d+(?:[.+-][0-9A-Za-z._-]+)?$/.test(tag);
  function select(releases){
    if(!Array.isArray(releases))return null;
    const candidates=releases.filter(item=>item && !item.draft && validTag(item.tag_name) &&
      Number.isFinite(Date.parse(item.published_at)) && Array.isArray(item.assets));
    candidates.sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at));
    for(const item of candidates){
      const has=name=>item.assets.some(asset=>asset.name===name && asset.state==='uploaded' && asset.size>0);
      if(!has('SlateSetup.exe'))continue;
      return {
        tag:item.tag_name, pre:Boolean(item.prerelease),
        beta:/\bbeta\b/i.test(item.name||''), checksum:has('SlateSetup.exe.sha256'),
        published:Date.parse(item.published_at)
      };
    }
    return null;
  }
  function label(release){
    const tag=release.tag;
    if(/alpha|beta|preview|rc/i.test(tag))return tag;
    if(release.beta || tag==='v0.5.4')return tag+' Beta';
    return release.pre?tag+' Pre-release':tag;
  }
  function urls(release){
    const encoded=encodeURIComponent(release.tag);
    const installer=repo+'/releases/download/'+encoded+'/SlateSetup.exe';
    return {notes:repo+'/releases/tag/'+encoded,installer,checksum:installer+'.sha256'};
  }
  if(typeof document==='undefined'){
    module.exports={select,label,urls,endpoint};return;
  }
  function show(release){
    if(!validTag(release?.tag))return;
    const links=urls(release);
    document.querySelectorAll('[data-version]').forEach(el=>{el.textContent=label(release)});
    document.querySelectorAll('[data-release]').forEach(a=>{a.href=links.notes});
    document.querySelectorAll('[data-installer]').forEach(a=>{
      a.href=links.installer;
    });
    document.querySelectorAll('[data-checksum]').forEach(a=>{
      a.hidden=!release.checksum;
      a.href=links.checksum;
    });
  }
  let busy=false;
  let next=0;
  async function refresh(){
    if(busy || document.hidden || Date.now()<next)return;
    const now=Date.now();
    let cached;
    try{cached=JSON.parse(localStorage.getItem(key))}catch{}
    const snapshot=document.querySelector('meta[name="slate-release"]');
    const builtAt=Number(snapshot?.content||0);
    if(cached?.checked<=now && cached.checked>=builtAt && validTag(cached?.release?.tag)){
      if(now-cached.checked<86400000) show(cached.release);
      if(now-cached.checked<ttl){next=cached.checked+ttl;return}
    }
    busy=true;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),4800);
    try{
      const response=await fetch(endpoint,{signal:controller.signal,credentials:'omit',cache:'no-cache',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error('Release feed unavailable');
      const release=select(await response.json());
      if(!release)throw Error('Windows release unavailable');
      show(release);
      next=now+ttl;
      try{localStorage.setItem(key,JSON.stringify({checked:now,release}))}catch{}
    } catch {
      // Preserve the static release link on network errors or rate limits.
      next=now+120000;
    } finally {
      clearTimeout(timeout);
      busy=false;
    }
  }
  refresh();
  setInterval(refresh,ttl);
  addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',refresh);
})();
