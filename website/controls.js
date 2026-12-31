(() => {
  'use strict';
  for (const type of ['contextmenu','selectstart','dragstart']) {
    document.addEventListener(type, event => event.preventDefault(), true);
  }
  for (const item of document.querySelectorAll('.faq-item')){
    const glyph=item.querySelector('.si-plus-close');
    const sync=()=>{glyph.dataset.state=item.open?'close':'plus'};
    item.addEventListener('toggle',sync);
    sync();
  }
  const draws=document.querySelectorAll('.si-approved,.si-check-draw');
  if(draws.length && 'IntersectionObserver' in window){
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(!entry.isIntersecting)continue;
        entry.target.classList.add('si-play');
        observer.unobserve(entry.target);
      }
    },{threshold:.5});
    draws.forEach(glyph=>{
      observer.observe(glyph);
      const row=glyph.closest('.capability-row,.point-check')||glyph;
      row.addEventListener('pointerenter',()=>{
        glyph.classList.remove('si-play');
        void glyph.getBoundingClientRect();
        glyph.classList.add('si-play');
      });
    });
  }
  if (!window.anime) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = document.querySelectorAll('.button,.browse,.appearance,.menu-toggle,.close-photo,.views button,.plain-action,.focus-shot,.route-switch button');
  const held = new Map();
  for (const button of buttons) {
    button.classList.add('kinetic');
    const state = {size:1, lift:0};
    let over=false, focused=false, down=false;
    function paint(){
      const style=button.style;
      style.setProperty('--size-feedback',state.size);
      style.setProperty('--lift-feedback',state.lift+'px');
    }
    function animate(){
      anime.remove(state);
      const hover=(over || focused) && !down;
      if(reduced.matches || button.matches(':disabled,[aria-disabled=true]')){
        Object.assign(state,{size:1,lift:0});
        paint();
        return;
      }

      anime({
        targets:state,
        size:down ? .978 : 1,
        lift:hover && button.matches('.button') ? -1 : 0,
        duration:down ? 100 : 225,
        easing:down ? 'easeOutQuad' : 'cubicBezier(.25,.1,.2,1)',
        update:paint,complete:paint
      });
    }
    function release(){
      if(!down)return;
      down=false;
      animate();
    }
    button.addEventListener('pointerenter',e=>{
      if(e.pointerType==='touch')return;
      over=true;
      animate();
    });
    button.addEventListener('pointerleave',()=>{over=false;down=false;animate()});
    button.addEventListener('pointerdown',e=>{
      if(e.button!==0 || !e.isPrimary)return;
      held.set(e.pointerId,release);
      down=true;
      animate();
    });
    button.addEventListener('keydown',e=>{
      if(e.repeat || !(e.key==='Enter'||(e.key===' '&&button.tagName==='BUTTON')))return;
      down=true;
      animate();
    });
    button.addEventListener('keyup',release);
    button.addEventListener('focus',()=>{
      focused=button.matches(':focus-visible');
      if(focused)animate();
    });
    button.addEventListener('blur',()=>{focused=false;down=false;animate()});
    reduced.addEventListener('change',animate);
    window.addEventListener('blur',()=>{over=false;focused=false;down=false;animate()});
  }
  for(const type of ['pointerup','pointercancel']){
    window.addEventListener(type,e=>{
      held.get(e.pointerId)?.();
      held.delete(e.pointerId);
    },true);
  }
  window.addEventListener('blur',()=>held.clear());
})();
