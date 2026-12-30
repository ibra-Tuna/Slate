(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let light = false;
  try { light = localStorage.getItem('slate.theme') === 'light' } catch {}
  function apply() {
    root.classList.toggle('light',light);
    root.classList.toggle('dark',!light);
    document.querySelector('meta[name="theme-color"]').content = light ? '#ffffff':'#09090b';
    const glyph=document.querySelector('.si-theme-toggle');
    if(glyph)glyph.dataset.state=light?'light':'dark';
    document.querySelector('.appearance')?.setAttribute('aria-checked',String(light));
  }
  apply();
  document.addEventListener('DOMContentLoaded',()=>{
    const toggle = document.querySelector('.appearance');
    apply();
    function change(){
      light=!light;
      apply();
      try {localStorage.setItem('slate.theme',light?'light':'dark')} catch {}
    }
    let running=false;
    let requested=light;
    toggle.addEventListener("mousedown", event => { if (event.detail > 1) event.preventDefault() });
    toggle.onclick=async()=>{
      requested=!requested;
      if(running)return;
      running=true;
      try {
        while(requested!==light){
          if(reduced.matches){change();continue}
          const rect=toggle.getBoundingClientRect();
          const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
          const radius=Math.ceil(Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y)));
          root.style.setProperty('--origin',x+'px '+y+'px');
          root.style.setProperty('--radius',radius+'px');
          const before=light;
          root.classList.add('splash');
          try {
            if(document.startViewTransition){
              const transition=document.startViewTransition(change);
              await transition.finished;
            }else{
              const wave=document.createElement('div');
              wave.className='theme-wave';
              wave.style.background=light?'#09090b':'#fff';
              document.body.append(wave);
              try{
                await wave.animate({clipPath:['circle(0 at var(--origin))','circle(var(--radius) at var(--origin))']},{duration:300,fill:'forwards'}).finished;
                change();
                await wave.animate({opacity:[1,0]},{duration:180}).finished;
              }finally{wave.remove()}
            }
          }catch{if(before===light)change()}
          finally{root.classList.remove('splash')}
        }
      }finally{running=false}
    };
    addEventListener('pageshow',()=>{
      try {light=requested=localStorage.getItem('slate.theme')==='light';apply()}catch{}
    });
    const viewer=document.querySelector('dialog');
    if(!viewer)return;
    const area=viewer.querySelector('.magnify');
    const backdrop=document.createElement('div');
    backdrop.className='viewer-shade';
    viewer.prepend(backdrop);
    const slides=[...document.querySelectorAll('.slide')];
    const tabs=[...document.querySelectorAll('.views button')];
    let current=slides.findIndex(el=>!el.hidden);
    let opener;
    function enlarge(photo) {
      area.setAttribute('aria-label',photo.querySelector('img').alt+'. Toggle zoom');
      area.replaceChildren(...[...photo.children].map(img=>img.cloneNode()));
      area.scrollTo(0,0);
    }
    const pill=document.querySelector('.views i');
    const system=pill && window.rebound && new rebound.SpringSystem();
    let springs;
    function position(){
      const button=tabs[current];
      const target=[button.offsetLeft,button.offsetTop,button.offsetWidth];
      pill.style.height=button.offsetHeight+'px';
      function draw([x,y,width]){
        pill.style.width=width+'px';
        pill.style.transform='translate('+x+'px,'+y+'px)';
      }
      if(!system){draw(target);return}
      if(!springs){
        pill.classList.add('spring');
        springs=target.map(value=>system.createSpring(143,16).setOvershootClampingEnabled(true).setCurrentValue(value));
        system.addListener({
          onAfterIntegrate:()=>draw(springs.map(spring=>spring.getCurrentValue()))
        });
        draw(target);
        reduced.addEventListener('change',position);
        return;
      }
      springs.forEach((spring,i)=>{
        if(reduced.matches) spring.setCurrentValue(target[i]);
        else spring.setEndValue(target[i]);
      });
      if(reduced.matches)draw(target);
    }
    const frame=document.querySelector('.slides');
    const motion=()=>!reduced.matches && typeof area.animate==='function';
    const activeImage=parent=>parent.querySelector(root.classList.contains('light')?'.shot-light':'.shot-dark');
    let sliding=false, queued=null;
    let finishSlide=()=>{};
    const stepFrom=()=>queued?.index ?? current;
    const ease='cubic-bezier(.33,0,.18,1)';
    function scrollImages(container,previous,next,direction){
      // One translating strip keeps both native 8:5 frames aligned at every pixel.
      const strip=document.createElement('div');
      strip.className='shot-strip';
      strip.setAttribute('aria-hidden','true');
      for(const image of direction>0?[previous,next]:[next,previous]){
        const copy=image.cloneNode();
        copy.removeAttribute('class');
        strip.append(copy);
      }
      container.append(strip);
      const frames=[{transform:'translateX(0)'},{transform:'translateX(-50%)'}];
      // Reverse the geometry only. Both directions accelerate and settle alike.
      sliding=true;
      const slide=strip.animate(direction>0?frames:frames.reverse(),{
        duration:410,easing:ease,fill:'both'
      });
      finishSlide=(continueMotion=false)=>{
        sliding=false;
        slide.onfinish=null;
        slide.cancel();
        strip.remove();
        finishSlide=()=>{};
        const pending=queued;
        queued=null;
        if(pending)select(pending.index,pending.focus,continueMotion);
      };
      slide.onfinish=()=>finishSlide(true);
    }
    toggle.addEventListener('click',()=>finishSlide(),true);
    reduced.addEventListener('change',()=>finishSlide());
    let closing=false;
    function select(index,focus=false,animate=true){
      if(closing && animate)return;
      if(sliding){
        queued={index,focus};
        return;
      }
      const dest=((index%tabs.length)+tabs.length)%tabs.length;
      const direction=Math.sign(index-current);
      if(dest!==current){
        const previous=activeImage(viewer.open?area:slides[current]);
        current=dest;
        tabs.forEach((tab,i)=>{
          tab.setAttribute('aria-pressed',String(i===current));
          slides[i].hidden=i!==current;
        });
        if(viewer.open){
          resetZoom();
          enlarge(slides[current].querySelector('.photo'));
        }
        if(animate && motion())scrollImages(viewer.open?area:frame,previous,activeImage(viewer.open?area:slides[current]),direction);
      }
      if(!viewer.open && focus)tabs[current].focus({preventScroll:true});
      position();
    }
    if(tabs.length){
      document.querySelectorAll('.browse').forEach(button=>{
        button.onclick=()=>select(stepFrom()+(button.classList.contains('next')?1:-1));
      });
      new ResizeObserver(position).observe(pill.parentElement);
      document.fonts.ready.then(position);
    }
    tabs.forEach((tab,i)=>tab.onclick=()=>select(i));
    if(tabs.length)select(current);
    function resetZoom(){
      area.classList.remove('zoom');
      area.setAttribute('aria-pressed','false');
      area.scrollTo(0,0);
    }
    function morph(rect,reverse){
      if(!motion())return;
      const full=area.getBoundingClientRect();
      const start='translate('+(rect.left-full.left)+'px,'+(rect.top-full.top)+'px) scale('+rect.width/full.width+')';
      const options={duration:reverse?310:400,easing:reverse?'cubic-bezier(.82,0,.67,1)':ease,direction:reverse?'reverse':'normal',fill:'both'};
      const animation=area.animate([{transform:start,borderRadius:'8px'},{transform:'none',borderRadius:'0px'}],options);
      const shade=backdrop.animate([{opacity:0},{opacity:.98}],options);
      const controls=[...viewer.querySelectorAll('button')].map(button=>button.animate([{opacity:0},{opacity:0,offset:.5},{opacity:1}],options));
      return animation.finished.catch(()=>{}).then(()=>{
        [animation,shade,...controls].forEach(effect=>effect.cancel());
      });
    }
    let entering;
    document.querySelectorAll('.photo').forEach(photo=>photo.onclick=()=>{
      finishSlide();
      photo=slides[current]?.querySelector(".photo")||photo;
      opener=photo;
      const rect=photo.getBoundingClientRect();
      enlarge(photo);
      viewer.showModal();
      const closeIcon=viewer.querySelector('.si-x-draw');
      closeIcon.classList.remove('si-play');
      void closeIcon.getBoundingClientRect();
      closeIcon.classList.add('si-play');
      entering=morph(rect,false);
    });
    async function closeViewer(){
      if(closing)return;
      closing=true;
      await entering;
      finishSlide();
      resetZoom();
      const target=slides[current]?.querySelector('.photo')||opener;
      await morph(target.getBoundingClientRect(),true);
      viewer.close();
      closing=false;
    }
    viewer.querySelector('.close-photo').onclick=closeViewer;
    viewer.oncancel=e=>{e.preventDefault();closeViewer()};
    viewer.onclick=e=>{if(e.target===viewer)closeViewer()};
    area.tabIndex=0;
    area.setAttribute('role','button');
    area.setAttribute('aria-pressed','false');
    area.onclick=()=>{
      if(closing)return;
      finishSlide();
      const zooming=!area.classList.contains('zoom');
      const img=activeImage(area);
      const before=img.getBoundingClientRect();
      area.classList.toggle('zoom',zooming);
      area.setAttribute('aria-pressed',String(zooming));
      if(zooming)area.scrollTo((area.scrollWidth-area.clientWidth)/2,(area.scrollHeight-area.clientHeight)/2);
      if(motion()){
        const after=img.getBoundingClientRect();
        const from='translate('+(before.left-after.left)+'px,'+(before.top-after.top)+'px) scale('+before.width/after.width+')';
        img.getAnimations().forEach(animation=>animation.cancel());
        img.animate([{transform:from},{transform:'none'}],{duration:320,easing:ease});
      }
    };
    area.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){
        e.preventDefault();
        area.click();
      }
    };
    viewer.onclose=()=>{
      area.classList.remove('zoom');
      area.setAttribute('aria-pressed','false');
      (slides[current]?.querySelector('.photo')||opener)?.focus({preventScroll:true});
    };
    if(!tabs.length)return;
    document.addEventListener('keydown',e=>{
      if(!viewer.open&&!e.target.closest('.gallery'))return;
      if(e.altKey||e.ctrlKey||e.metaKey||e.target===area&&area.classList.contains('zoom'))return;
      if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){
        e.preventDefault();
        select(e.key==='Home'?0:e.key==='End'?tabs.length-1:stepFrom()+(e.key==='ArrowRight'?1:-1),true);
      }
    });
    for(const surface of [frame,area]){
      let start;
    surface.addEventListener('touchcancel',()=>{start=null},{passive:true});
    surface.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true});
    surface.addEventListener('touchend',e=>{
      if(!start||area.classList.contains('zoom'))return;
      const dx=e.changedTouches[0].clientX-start.clientX;
      if(Math.abs(dx)>48 && Math.abs(dx)>Math.abs(e.changedTouches[0].clientY-start.clientY)*2)select(stepFrom()+(dx<0?1:-1));
      start=null;
    },{passive:true});
    }
  });
})();
