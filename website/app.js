(() => {
  const root = document.documentElement;
  const $ = selector => document.querySelector(selector);
  const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const nav = $('.nav-links');
  const menu = $('.menu-toggle');
  const indicator = $('.slider');
  const motionActive = () => !systemMotion.matches;
  const reducedMotion = !motionActive();
  systemMotion.addEventListener('change',()=>{
    root.classList.add('entered');
    document.querySelectorAll('.reveal').forEach(el=>el.classList.add('is-visible','settled'));
    document.querySelectorAll('.letter-reveal').forEach(el=>el.classList.add('is-letter-visible'));
  });
  root.classList.add('js-ready');
  document.addEventListener('animationend',event=>{
    if(event.animationName==='settle')root.classList.add('entered');
    if(event.animationName==='enter') event.target.classList.add('settled');
  });

  function setMenu(open) {
    nav.classList.toggle('is-open',open);
    menu.querySelector('.si-menu-close').dataset.state=open?'close':'menu';
    menu.setAttribute('aria-expanded',String(open));
    menu.setAttribute('aria-label',open?'Close navigation':'Open navigation');
  }
  menu.addEventListener('click',()=>{
    setMenu(!nav.classList.contains('is-open'));
    if (nav.classList.contains('is-open')) nav.querySelector('a').focus({preventScroll:true});
  });
  document.addEventListener('keydown',event=>{
    if(event.key !== 'Escape') return;
    if(nav.classList.contains('is-open')){setMenu(false);menu.focus()}
  });
  function dismiss(event) {
    if(!nav.contains(event.target)&&!menu.contains(event.target)) setMenu(false);
  }
  document.addEventListener('pointerdown',dismiss);
  document.addEventListener('focusin',dismiss);
  nav.addEventListener('click',event=>{if(event.target.closest('a'))setMenu(false)});
  document.querySelectorAll('.nav-links a,.nav-actions>.button').forEach((el,i)=>el.style.setProperty('--i',i+1));
  let active = nav.querySelector('[aria-current=page]');
  const faq = document.querySelector('#faq');
  const faqLink = nav.querySelector('.nav-faq');
  if (faq) {
    new IntersectionObserver(([entry])=>{
      active = entry.isIntersecting ? faqLink : null;
      if (active) faqLink.setAttribute('aria-current','location');
      else faqLink.removeAttribute('aria-current');
      if (!nav.matches(':hover,:focus-within')) slide(active);
    },{rootMargin:'-80px 0px -35% 0px'}).observe(faq);
  }
  function slide(item) {
    if (!item?.offsetWidth) { indicator.classList.remove('ready'); return; }
    indicator.style.width = item.offsetWidth+'px';
    indicator.style.transform = 'translateX('+item.offsetLeft+'px)';
    indicator.classList.add('ready');
  }
  for(const item of nav.querySelectorAll('a')){
    item.addEventListener('pointerenter',()=>slide(item));
    item.addEventListener('focus',()=>slide(item));
  }
  nav.addEventListener('pointerleave',()=>slide(active));
  nav.addEventListener('focusout',()=>slide(active));
  new ResizeObserver(()=>slide(active)).observe(nav);
  slide(active);
  function compactHeader(){
    if(scrollY>42)root.classList.add('scrolled');
    else if(scrollY<24)root.classList.remove('scrolled');
  }
  addEventListener('scroll',compactHeader,{passive:true});
  compactHeader();

  // Warm likely destinations without delaying navigation or covering the current page.
  const warmed = new Set();
  function warm(event) {
    if (navigator.connection?.saveData) return;
    const link = event.target.closest?.('a[href]');
    if(!link || link.origin!==location.origin || link.pathname===location.pathname ||
        !link.pathname.endsWith('.html') || warmed.has(link.href)) return;
    const hint = document.createElement('link');
    hint.rel='prefetch';
    hint.href=link.href;
    document.head.append(hint);
    warmed.add(link.href);
  }
  document.addEventListener('pointerover',warm,{passive:true});
  document.addEventListener('focusin',warm);

  // Animate small groups separately, so long panels can be read while scrolling.
  const groups = [
    '.lead > :not(h1), .page-hero-inner > :not(h1), .download-inner > :not(h1)',
    '.workspace, .section-heading, .story-grid, .page-bottom-link, .footer-inner',
    '.model-row, .model-setting, .local-points > div, .requirement-row, .faq-item',
    '.bar, .folder, .tree button, .tabs button, .conversation > *, .demo-file, .diff-line',
    '.capability-icon, .workflow-icon, .workflow-meta, .workflow-step p, .capability-row p',
    '.resources a, .footer-links a, .download-meta span, .release-options a, .under > *'
  ];
  for(const el of document.querySelectorAll(groups.join(','))){
    el.classList.add('reveal');
    const position = Array.from(el.parentElement.children).indexOf(el);
    el.style.setProperty('--delay', Math.min(6, position) * 45 + 'ms');
  }
  document.addEventListener('focusin',e=>{
    for(let el=e.target;el;el=el.parentElement){
      if(el.matches('.reveal')) el.classList.add('is-visible');
    }
  });
  for(const card of document.querySelectorAll('.button')){
    card.addEventListener('pointermove',event=>{
      if(!motionActive()||event.pointerType==='touch')return;
      const r=card.getBoundingClientRect();
      card.style.setProperty('--mx',(event.clientX-r.left)+'px');
      card.style.setProperty('--my',(event.clientY-r.top)+'px');
    },{passive:true});
  }
  // Reveal sections and animate each heading character as its section enters view.
  const revealItems = document.querySelectorAll('.reveal');
  const headings = Array.from(document.querySelectorAll('h1'));
  const animateHeading = (heading) => requestAnimationFrame(() => heading.classList.add('is-letter-visible'));
  const letterReveal = (heading) => {
    if (heading.dataset.lettersReady === 'true') return;
    const accessibleText = (heading.innerText || heading.textContent || '').replace(/\s+/g, ' ').trim();
    heading.setAttribute('aria-label', accessibleText);
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.nodeValue && node.nodeValue.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let index = 0;
    nodes.forEach((node) => {
      const fragment = document.createDocumentFragment();
      const tokens = node.nodeValue.match(/\s+|[^\s]+/g) || [];
      tokens.forEach((token) => {
        if (/^\s+$/.test(token)) {
          fragment.appendChild(document.createTextNode(token));
          return;
        }
        // Keep a whole word together so the stagger never creates awkward mid-word line breaks.
        const word = document.createElement('span');
        word.className = 'letter-reveal-word';
        word.setAttribute('aria-hidden', 'true');
        Array.from(token).forEach((character) => {
          const letter = document.createElement('span');
          letter.className = 'letter-reveal-char';
          letter.style.setProperty('--letter-index', String(Math.min(index, 36)));
          letter.textContent = character;
          word.appendChild(letter);
          index += 1;
        });
        fragment.appendChild(word);
      });
      node.parentNode.replaceChild(fragment, node);
    });
    heading.classList.add('letter-reveal');
    heading.dataset.lettersReady = 'true';
  };
  if (!reducedMotion) headings.forEach(letterReveal);

  const revealHeadingGroup = (node) => {
    if (node.matches('h1')) animateHeading(node);
    node.querySelectorAll?.('h1').forEach(animateHeading);
  };
  if ('IntersectionObserver' in window && !reducedMotion) {
    const observer = new IntersectionObserver((entries, instance) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          revealHeadingGroup(entry.target);
          instance.unobserve(entry.target);
        }
      });
    }, { threshold: 0, rootMargin: '0px 0px 28px 0px' });
    revealItems.forEach((item) => observer.observe(item));

    const standaloneHeadings = headings.filter((heading) => !heading.closest('.reveal'));
    const headingObserver = new IntersectionObserver((entries, instance) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animateHeading(entry.target);
          instance.unobserve(entry.target);
        }
      });
    }, { threshold: 0.18, rootMargin: '0px 0px -28px 0px' });
    standaloneHeadings.forEach((heading) => headingObserver.observe(heading));
  } else {
    revealItems.forEach((item) => item.classList.add('is-visible','settled'));
    headings.forEach((heading) => heading.classList.add('is-letter-visible'));
  }

})();
