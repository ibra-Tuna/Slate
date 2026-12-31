(() => {
  'use strict';
  const $=s=>document.querySelector(s);
  const motion=matchMedia('(prefers-reduced-motion: no-preference)');
  const trial=$('.trial');
  if(trial){
    const before=['− const [n, setN] = useState(0);','minus'];
    const after=[['+ const [count, setCount] = useState(0);','plus'],['+ const label = `Clicked ${count}`;','plus']];
    const original=[['const [n, setN] = useState(0);','']];
    const kept=after.map(([s])=>[s.slice(2),'']);
    const deny=$('#decline'), approve=$('#approve'), reset=$('#reset-trial');
    const states={
      edit:['Edit','Apply this edit?',[before,...after],'Red lines will be removed. Green lines will be added.','Deny','Approve','denied','command'],
      denied:['Declined','File unchanged',original,'The edit was declined. No test command was requested.','','Try again',null,'edit'],
      command:['Command','Run the test command?',[['npm test -- --run src/App.test.tsx','']],'The edit is approved. Running a shell command needs your permission.','Deny','Approve','skipped','allowed'],
      skipped:['Review','Edit applied, tests skipped',kept,'The change stays in App.tsx. You declined the test command.','Revert edit','Keep edit','reverted','saved'],
      allowed:['Review','Edit and tests approved',kept,'In Slate, the command would now run in the project folder. No tests run in this demo.','Revert edit','Keep edit','reverted','saved'],
      saved:['Done','Edit kept',kept,'You kept the revised counter in the sample file.','','Try again',null,'edit'],
      reverted:['Reverted','Original code restored',original,'Reverting the file undid the sample edit.','','Try again',null,'edit']
    };
    let current='edit';
    function render(name){
      current=name;
      const [step,title,lines,info,left,right]=states[name];
      $('#trial-path').textContent=name==='command'?'PowerShell · slate-demo':'src/App.tsx';
      $('.trial-step').textContent=step;
      $('#trial-title').textContent=title;
      $('#trial-info').textContent=info;
      const code=$('#trial-code');
      code.replaceChildren(...lines.map(([text,kind])=>{
        const line=document.createElement('code');
        line.textContent=text;
        line.className=kind;
        return line;
      }));
      if(motion.matches)code.querySelectorAll('code').forEach((line,i)=>line.animate(
        [{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],
        {duration:230,delay:i*42,easing:'ease-out',fill:'backwards'}));
      if(!left && document.activeElement===deny)reset.focus({preventScroll:true});
      deny.hidden=!left;
      deny.textContent=left;
      approve.textContent=right;
      if(document.activeElement===approve && name==='command')$('#trial-title').focus({preventScroll:true});
    }
    $('#trial-title').tabIndex=-1;
    deny.onclick=()=>render(states[current][6]);
    approve.onclick=()=>render(states[current][7]);
    reset.onclick=()=>render('edit');
  }
  const choices=[...document.querySelectorAll('.route-switch button')];
  choices.forEach((button,index)=>button.onclick=()=>{
    if(button.getAttribute('aria-pressed')==='true')return;
    const block=$('.privacy');
    block.classList.toggle('cloud',!!index);
    choices.forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
    const copy=$('.privacy .section-copy');
    copy.textContent=index
      ?'Your message and any context you include go to the selected provider. Agent actions and image input still require a local model.'
      :'Slate sends your prompt and project context to Ollama on this PC. Both stay on your machine.';
    if(motion.matches)copy.animate([{opacity:.25},{opacity:1}],{duration:270});
  });
  const shortcuts=$('.shortcuts');
  if(shortcuts && location.hash==="#shortcuts")shortcuts.open=true;
  if(shortcuts)shortcuts.ontoggle=()=>{
    shortcuts.querySelector('summary').textContent=shortcuts.open?'Hide shortcuts':'Show shortcuts';
  };
  const copy=$('#copy-hash');
  if(copy){
    let timer;
    copy.onclick=async()=>{
      const button=copy.querySelector('span');
      const text=$('#hash-command').textContent;
      try{
        await navigator.clipboard.writeText(text);
        button.textContent='Copied';
      }catch{
        window.prompt('Copy this PowerShell command',text);
        return;
      }
      clearTimeout(timer);
      timer=setTimeout(()=>button.textContent='Copy command',2000);
    };
    const checksum=$('.shell [data-checksum]');
    const update=()=>$('#checksum-missing').hidden=!checksum.hidden;
    new MutationObserver(update).observe(checksum,{attributes:true,attributeFilter:['hidden']});
    update();
  }
  const logo=$('.footer-brand');
  const assemble=()=>{
    if(!motion.matches)return;
    logo.querySelectorAll('rect').forEach(tile=>{
      tile.getAnimations().forEach(animation=>animation.cancel());
      const x=Number(tile.getAttribute('x')),y=Number(tile.getAttribute('y'));
      tile.animate([{opacity:1},{opacity:.12,offset:.29},{opacity:1}],
        {duration:290,delay:14*x+24*((x+y*3)%5),easing:'ease-in-out'});
    });
  };
  logo.parentElement.addEventListener('pointerenter',assemble);
  logo.parentElement.addEventListener('focus',assemble);
})();
