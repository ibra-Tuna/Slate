const fs = require('node:fs');
const vm = require('node:vm');
// The desktop repo can use "type": "module". Read the buildless client as a
// classic script so the release selection is identical in both environments.
const source = fs.readFileSync('website/releases.js','utf8');
const shared = {exports:{}};
vm.runInNewContext(source,{module:shared});
const {endpoint, select, urls, label}=shared.exports;

async function latest(){
  const response = await fetch(endpoint,{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('GitHub HTTP '+response.status);
  const release=select(await response.json());
  if(!release)throw Error('No Windows release');
  return release;
}
async function build(){
  let release;
  for(let attempt=0;attempt<3;attempt++){
    try {release=await latest();break}
    catch(error){
      if(attempt===2)throw error;
      await new Promise(resolve=>setTimeout(resolve,5000*(attempt+1)));
    }
  }
  const links=urls(release);
  const checked=Date.now();
  const pages=[];
  for(const file of fs.readdirSync('website').filter(name=>name.endsWith('.html'))){
    const path='website/'+file;
    const html=fs.readFileSync(path,'utf8')
      .replace(/<meta name="slate-release" content="[0-9]+">\s*/g,'')
      .replace('</head>','<meta name="slate-release" content="'+checked+'">\n</head>')
      .replace(/data-version>[^<]*/g,'data-version>'+label(release))
      .replace(/data-release href="[^"]+"/g,'data-release href="'+links.notes+'"')
      .replace(/data-installer href="[^"]+"/g,'data-installer href="'+links.installer+'"')
      .replace(/data-checksum(?: hidden)? href="[^"]+"/g,
        'data-checksum'+(release.checksum?'':' hidden')+' href="'+links.checksum+'"');
    if(!html.includes('data-installer href="'+links.installer+'"') ||
       [...html.matchAll(/data-(installer|checksum|release) [^>]*?href="([^"]+)"/g)]
         .some(([,kind,url])=>url!==links[kind==='release'?'notes':kind])){
      throw Error('Release link validation failed in '+file);
    }
    pages.push({path,html});
  }
  if(!pages.some(page=>page.path==='website/index.html'))throw Error('Missing homepage');
  for(const {path,html} of pages)fs.writeFileSync(path,html);
  console.log('Windows release',release.tag);
}
// Stop before uploading so a transient error cannot roll back the live installer.
build().catch(error=>{console.error(error.message);process.exitCode=1});
