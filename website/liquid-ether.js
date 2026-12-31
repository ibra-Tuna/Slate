/* Halftone · Liquid Ether. Adapted from the supplied simulation for a single
   WebGL2 context with no external runtime and a smaller Canvas 2D fallback. */
(() => {
  'use strict';
  const stage = document.querySelector('.opening .ether');
  if (!stage) return;
  const hero = stage.closest('.opening');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const settings = Object.freeze({ intensity: .28, spacing: 18, trail: 100, idle: true });
  const decay = .907 + settings.trail * .00081;
  let inView = false;
  const touch = matchMedia('(pointer: coarse)');
  const clamp = (x,min,max)=>Math.max(min,Math.min(max,x));
  let width, height, renderer, running = false, raf = 0, prev = 0, time = 0;
  let lastInput = -Infinity, presence = 0;
  let pulseAt=-10, origin=[0,0], sweep=[0,0];
  let lastPoint, point, pointerInside = false, lastAuto = false;

  let sign=0,activeBrand=false;
  const brand=document.querySelector('.brand-home');
  const highlight=()=>{activeBrand=brand.matches(':hover,:focus-visible')};
  for(const event of ['pointerenter','pointerleave','focus','blur'])brand.addEventListener(event,highlight);
  function sync(){
    if (reduce.matches || document.hidden || !inView) {
      stop();
      if (reduce.matches) {
        stage.classList.remove('running');
        if (renderer) renderer.canvas.hidden = true;
      }
    } else start();
  }
  function resize(){
    width=stage.clientWidth;
    height=stage.clientHeight;
    if(width && height && renderer) renderer.resize();
    lastPoint=null;
    start();
  }
  function track(e){
    const now=performance.now();
    if(!inView || reduce.matches || !width || !height)return;
    const rect = stage.getBoundingClientRect();
    const x = (e.clientX-rect.left)/rect.width;
    const y = 1-(e.clientY-rect.top)/rect.height;
    if (x<0 || x>1 || y<0 || y>1) {
      if (pointerInside) leave();
      return;
    }
    if(!pointerInside || now-lastInput>1300)lastPoint=null;
    pointerInside=true;
    point=[x,y];
    if(e.type==='pointerdown' && !e.target.closest('a,button')){
      pulseAt=time;
      origin=point;
    }
    lastInput=now;
    start();
  }
  function leave(){
    pointerInside=false;
    lastInput=performance.now();
  }
  function stop(){
    cancelAnimationFrame(raf);
    running=false;
    pointerInside=false;
    lastPoint=null;
    pulseAt=-10;
    prev=0;
  }
  function start(){
    if(running || !inView || reduce.matches || document.hidden || !width || !height)return;
    running=true;
    raf=requestAnimationFrame(frame);
  }
  function frame(now){
    const interval = touch.matches ? 1000/30 : (now-lastInput<750 ? 1000/60 : 1000/30);
    if(prev && now-prev < interval-1){raf=requestAnimationFrame(frame);return}
    const dt = prev ? Math.min(.05,(now-prev)/1000) : .026;
    time+=dt;
    prev=now;
    if(!renderer){
      try { renderer=webgl(); renderer.resize() }
      catch { renderer=fallback(); renderer.resize() }
    }
    const auto = settings.idle && now-lastInput>1700;
    let pos=point || [.7,.5];
    if(auto){
      // Keep idle motion near the outer edges of the intro.
      const t=time*.56;
      pos=[.5+.385*Math.cos(t)+.026*Math.sin(2.1*t),
           .5+.32*Math.sin(t)+.032*Math.cos(t*2.4)];
    }
    if(lastAuto!==auto || !lastPoint)lastPoint=pos;
    lastAuto=auto;
    const activity = auto ? .62 : pointerInside ? 1 : 0;
    presence+=(activity-presence)*(1-Math.exp(-dt*7));
    const dx=(pos[0]-lastPoint[0])*width, dy=(pos[1]-lastPoint[1])*height;
    const radius=clamp(Math.min(width,height)*.205,87,208);
    const gain=(auto?2.2:1.15)*settings.intensity/Math.max(50,Math.hypot(dx,dy));
    const power = [dx*gain,dy*gain];
    // Sweep the brush across samples so quick movements leave a continuous wake.
    sweep=[dx,dy];
    lastPoint=pos;
    sign+=((activeBrand && width>760 ? 1 : 0)-sign)*(1-Math.exp(-dt*7));
    renderer.draw(pos,power,radius,dt);
    if(renderer.canvas.hidden)renderer.canvas.hidden=false;
    stage.classList.add('running');
    raf=requestAnimationFrame(frame);
  }

  function webgl(){
    const canvas = document.createElement('canvas');
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'low-power'});
    if(!gl || !gl.getExtension('EXT_color_buffer_float'))throw Error('Float targets unavailable');
    const vertex=`#version 300 es
      out vec2 uv;
      void main(){
        uv=vec2(float((gl_VertexID << 1) & 2),float(gl_VertexID & 2));
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`;
    const common=`#version 300 es
      precision highp float;
      in vec2 uv;
      out vec4 color;
      uniform sampler2D velocity, pressure, divergence;
      uniform vec2 px, screen, center, force, sweep, origin;
      uniform float age, phase, stamp;
      uniform float dt, damping, radius, spacing, intensity, pointer;
    `;
    function compile(type,src){
      const s=gl.createShader(type);
      gl.shaderSource(s,src); gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    const vs=compile(gl.VERTEX_SHADER,vertex);
    function program(fragment){
      const p=gl.createProgram();
      const fs=compile(gl.FRAGMENT_SHADER,common+fragment);
      gl.attachShader(p,vs); gl.attachShader(p,fs);gl.linkProgram(p);
      gl.deleteShader(fs);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      const loc={};
      for(const name of 'velocity pressure divergence px screen center force sweep origin age phase stamp dt damping radius spacing intensity pointer'.split(' ')){
        loc[name]=gl.getUniformLocation(p,name);
      }
      gl.useProgram(p);
      gl.uniform1i(loc.velocity,0);gl.uniform1i(loc.pressure,1);gl.uniform1i(loc.divergence,2);
      return {p,loc};
    }
    // BFECC advection and the original quadratic force splat in one pass.
    const advect=program(`
      void main(){
        vec2 ratio=max(screen.x,screen.y)/screen;
        vec2 spotOld=uv-texture(velocity,uv).xy*dt*ratio;
        vec2 forwardUV=spotOld+texture(velocity,spotOld).xy*dt*ratio;
        vec2 corrected=uv-(forwardUV-uv)*.5;
        vec2 source=corrected-texture(velocity,corrected).xy*dt*ratio;
        vec2 v=texture(velocity,source).xy*damping;
        vec2 offset=(uv-center)*screen;
        float along=clamp(-dot(offset,sweep)/max(1.,dot(sweep,sweep)),0.,1.);
        float d=1.-smoothstep(0.,radius,length(offset+sweep*along));
        v+=force*d*d*(1.-.48*along);
        color=vec4(clamp(v,vec2(-1.4),vec2(1.4)),0.,1.);
      }`);
    const divergence=program(`
      void main(){
        vec2 x=vec2(px.x,0.),y=vec2(0.,px.y);
        float dx=texture(velocity,uv+x).x-texture(velocity,uv-x).x;
        float dy=texture(velocity,uv+y).y-texture(velocity,uv-y).y;
        color=vec4(.5*(dx+dy)/dt);
      }`);
    const poisson=program(`
      void main(){
        vec2 x=vec2(px.x*2.,0.),y=vec2(0.,px.y*2.);
        float sum=texture(pressure,uv+x).r+texture(pressure,uv-x).r
                 +texture(pressure,uv+y).r+texture(pressure,uv-y).r;
        color=vec4(.25*sum-texture(divergence,uv).r);
      }`);
    const project=program(`
      void main(){
        vec2 x=vec2(px.x,0.),y=vec2(0.,px.y);
        float dx=texture(pressure,uv+x).r-texture(pressure,uv-x).r;
        float dy=texture(pressure,uv+y).r-texture(pressure,uv-y).r;
        vec2 v=texture(velocity,uv).xy-.5*vec2(dx,dy)*dt;
        vec2 b=min(uv,1.-uv)/px;
        color=vec4(v*smoothstep(0.,2.,min(b.x,b.y)),0.,1.);
      }`);
    // Liquid Ether halftone: the cursor and advected velocity each drive dot size.
    const halftone=program(`
      float signature(vec2 g,vec2 grid){
        if(stamp<.005)return 0.;
        vec2 cell=floor(g)-floor(grid*vec2(.13,.5))+vec2(2.,2.);
        if(any(lessThan(cell,vec2(0.)))||cell.x>5.||cell.y>4.)return 0.;
        int row=int(cell.y);
        int bits=row==0?47:row==1?8:row==2?15:row==3?1:14;
        return float((bits>>int(cell.x))&1)*stamp;
      }
      void main(){
        vec2 grid=screen/spacing;
        vec2 g=uv*grid;
        vec2 cc=(floor(g)+.5)/grid;
        vec2 flow=texture(velocity,cc).xy;
        float speed=length(flow);
        float wave=smoothstep(0.,.38,speed);
        float cursor=(1.-smoothstep(0.,radius,length((cc-center)*screen)))*pointer;
        vec2 radial=(cc-origin)*screen;
        float distancePx=length(radial);
        float ring=(1.-smoothstep(0.,34.,abs(distancePx-age*285.)))*(1.-smoothstep(.08,1.15,age));
        // Two curved wave fronts modulate the printed dots without moving the grid.
        float u=cc.y+.17*sin(6.2*cc.x+phase*.48)+.085*cos(10.*cc.x-phase*.35);
        float edge=smoothstep(.12,.43,abs(cc.x-.5));
        float tide=.52+.48*cos(u*9.+phase*.75+cc.x*8.);
        float swell=edge*(.11+.46*tide*tide*tide);
        float mark=signature(g,grid);
        float energy=max(max(wave,cursor),ring);
        float driver=mix(energy+swell*(1.-energy),mark,mark);
        // Keep every displaced dot inside its own cell, including the AA fringe.
        vec2 drift=flow/(.26+speed)+ring*radial/max(distancePx,1.);
        drift/=max(1.,length(drift));
        float r=1.29/spacing+driver*(.14+.22*intensity);
        float d=length(fract(g)-.5-drift*.138*(1.-mark));
        float aa=max(fwidth(d)*.67,.032);
        float alpha=1.-smoothstep(r-aa,r+aa,d);
        vec3 ground=vec3(9.,9.,11.)/255.;
        vec3 ink=vec3(.824,.866,.95);
        vec3 col=mix(ground,ink,alpha*(.23+driver*intensity*1.2+mark*.37));
        float glow=smoothstep(.0,.58,length(texture(velocity,uv).xy));
        col+=(1.-col)*ink*glow*intensity*.24;
        color=vec4(col,1.);
      }`);
    gl.deleteShader(vs);
    let w,h;
    const targets=[];
    function target(){
      const tex=gl.createTexture(),fb=gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
      for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE);
      const t={tex,fb};targets.push(t);return t;
    }
    const v0=target(),v1=target(),div=target();
    let p0=target(),p1=target();
    function resizeGPU(){
      const scale=Math.min(devicePixelRatio||1,1.55,Math.sqrt(2050000/(width*height)));
      canvas.width=Math.round(width*scale); canvas.height=Math.round(height*scale);
      const ratio=Math.min(.19,272/Math.max(width,height));
      w=Math.max(32,Math.round(width*ratio));h=Math.max(32,Math.round(height*ratio));
      for(const t of targets){
        gl.bindTexture(gl.TEXTURE_2D,t.tex);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,w,h,0,gl.RGBA,gl.HALF_FLOAT,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,t.fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t.tex,0);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete fluid surface');
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
    function bind(unit,texture){
      gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture.tex);
    }
    function draw(pos,power,radius,delta){
      const dt=clamp(delta*.63,.008,.023);
      function use(pass){
        const u=pass.loc;
        gl.useProgram(pass.p);
        gl.uniform2f(u.px,1/w,1/h); gl.uniform1f(u.dt,dt);
        gl.uniform2f(u.screen,width,height);
        gl.uniform2fv(u.center,pos);gl.uniform1f(u.radius,radius);
      }
      function run(out){
        gl.bindFramebuffer(gl.FRAMEBUFFER,out?.fb||null);
        gl.drawArrays(gl.TRIANGLES,0,3);
      }
      gl.viewport(0,0,w,h);
      use(advect);bind(0,v0);
      gl.uniform2fv(advect.loc.force,power);
      gl.uniform2fv(advect.loc.sweep,sweep);
      gl.uniform1f(advect.loc.damping,Math.pow(decay,delta*36));
      run(v1);
      use(divergence);bind(0,v1);run(div);
      use(poisson);bind(2,div);
      for(let n=0;n<10;n++){
        bind(1,p0);run(p1);[p0,p1]=[p1,p0];
      }
      use(project);bind(1,p0);run(v0);
      use(halftone);bind(0,v0);
      gl.uniform1f(halftone.loc.spacing,settings.spacing);
      gl.uniform1f(halftone.loc.intensity,settings.intensity);
      gl.uniform1f(halftone.loc.pointer,presence);
      gl.uniform1f(halftone.loc.phase,time);
      gl.uniform1f(halftone.loc.stamp,sign);
      gl.uniform2fv(halftone.loc.origin,origin);
      gl.uniform1f(halftone.loc.age,Math.min(2,time-pulseAt));
      gl.viewport(0,0,canvas.width,canvas.height);run();
    }
    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault();stop();
      canvas.remove();renderer=fallback();resize();
    });
    canvas.dataset.renderer='webgl2';
    stage.replaceChildren(canvas);
    return {canvas,resize:resizeGPU,draw};
  }

  // Portable fallback: bilinear backtracing with a low-resolution pressure solve.
  function fallback(){
    const canvas=document.createElement('canvas');
    canvas.dataset.renderer='canvas2d';
    const ctx=canvas.getContext('2d',{alpha:false});
    stage.replaceChildren(canvas);
    let w,h,u,v,u1,v1,p,q,div;
    function resizeCPU(){
      const scale=Math.min(devicePixelRatio||1,1.5,Math.sqrt(2050000/(width*height)));
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
      ctx.setTransform(scale,0,0,-scale,0,canvas.height);
      const step=Math.max(9,width/156);
      w=Math.ceil(width/step)+2;h=Math.ceil(height/step)+2;
      [u,v,u1,v1,p,q,div]=Array.from({length:7},()=>new Float32Array(w*h));
    }
    function sample(field,x,y){
      x=clamp(x,.01,w-1.01);y=clamp(y,.01,h-1.01);
      const i=Math.floor(x)+Math.floor(y)*w;
      x%=1;y%=1;
      return (field[i]*(1-x)+field[i+1]*x)*(1-y)+(field[i+w]*(1-x)+field[i+w+1]*x)*y;
    }
    function draw(pos,power,radius,dt){
      const cx=pos[0]*width,cy=pos[1]*height;
      const dx=width/(w-2),dy=height/(h-2);
      const sweep2=Math.max(1,sweep[0]**2+sweep[1]**2);
      const damping=Math.pow(decay,dt*36);
      for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
        const i=x+y*w;
        const sx=x-u[i]*dt*w*.62,sy=y-v[i]*dt*w*.62;
        const ox=(x-1)*dx-cx,oy=(y-1)*dy-cy;
        const along=clamp(-(ox*sweep[0]+oy*sweep[1])/sweep2,0,1);
        const d=Math.max(0,1-Math.sqrt((ox+sweep[0]*along)**2+(oy+sweep[1]*along)**2)/radius);
        const weight=(d*d*(3-2*d))**2*(1-.48*along);
        u1[i]=damping*sample(u,sx,sy)+power[0]*weight;
        v1[i]=damping*sample(v,sx,sy)+power[1]*weight;
      }
      for(let y=1;y<h-1;y++)for(let i=y*w+1;i<(y+1)*w-1;i++)div[i]=.5*(u1[i+1]-u1[i-1]+v1[i+w]-v1[i-w]);
      for(let n=0;n<6;n++){
        for(let y=1;y<h-1;y++)for(let i=y*w+1;i<(y+1)*w-1;i++)q[i]=(p[i+1]+p[i-1]+p[i+w]+p[i-w]-div[i])*.25;
        [p,q]=[q,p];
      }
      for(let y=1;y<h-1;y++)for(let i=y*w+1;i<(y+1)*w-1;i++){
        u[i]=u1[i]-.5*(p[i+1]-p[i-1]);v[i]=v1[i]-.5*(p[i+w]-p[i-w]);
      }
      ctx.fillStyle='#09090b';ctx.fillRect(0,0,width,height);
      const step=settings.spacing,age=time-pulseAt;
      const fade=clamp((1.15-age)/1.07,0,1);
      ctx.fillStyle='#d2ddf2';
      for(let y=step/2;y<height;y+=step)for(let x=step/2;x<width;x+=step){
        const fx=sample(u,x/dx+1,y/dy+1),fy=sample(v,x/dx+1,y/dy+1);
        const speed=Math.hypot(fx,fy);
        const rx=x-origin[0]*width,ry=y-origin[1]*height;
        const dist=fade?Math.hypot(rx,ry):0;
        const ring=fade*Math.max(0,1-Math.abs(dist-age*285)/34);
        const tx=fx/(.26+speed)+ring*rx/Math.max(dist,1),ty=fy/(.26+speed)+ring*ry/Math.max(dist,1);
        const shift=.138*step/Math.max(1,Math.hypot(tx,ty));
        const cursor=presence*Math.max(0,1-Math.hypot(x-cx,y-cy)/radius);
        const col=Math.floor(x/step)-Math.floor(width/step*.13)+2;
        const row=Math.floor(y/step)-Math.floor(height/step*.5)+2;
        const mark=col>=0 && col<6 && ([47,8,15,1,14][row]>>col&1)?sign:0;
        const bend=y/height+.17*Math.sin(6.2*x/width+time*.48)+.085*Math.cos(10*x/width-time*.35);
        const edge=clamp((Math.abs(x/width-.5)-.12)/.31,0,1);
        const tide=.52+.48*Math.cos(bend*9+time*.75+x/width*8);
        const swell=edge*edge*(3-2*edge)*(.11+.46*tide**3);
        const energy=Math.min(1,Math.max(mark,cursor,ring,speed/.38,swell));
        ctx.globalAlpha=.23+energy*settings.intensity*1.2+mark*.37;
        ctx.beginPath();
        ctx.arc(x+tx*shift,y+ty*shift,1.29+energy*step*(.14+settings.intensity*.22),0,2*Math.PI);
        ctx.fill();
      }
      ctx.globalAlpha=1;
    }
    return {canvas,resize:resizeCPU,draw};
  }
  reduce.addEventListener('change',sync);
  document.addEventListener('visibilitychange',sync);
  addEventListener('pagehide',stop);
  addEventListener('pageshow',sync);
  hero.addEventListener('pointermove',track,{passive:true});
  hero.addEventListener('pointerdown',track,{passive:true});
  hero.addEventListener('pointerup',e=>{if(e.pointerType!=='mouse')leave()},{passive:true});
  hero.addEventListener('pointercancel',leave);
  hero.addEventListener('pointerleave',leave);
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry])=>{
    inView = entry.isIntersecting;
    sync();
  }).observe(stage);
  resize();
})();
