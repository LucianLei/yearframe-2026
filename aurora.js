const fragment = `
precision highp float;
uniform vec2 uResolution;
uniform float uPhase;
uniform int uScene;
uniform int uSingleRing;
uniform int uSingleGroup;
uniform vec3 uWaveCounts;
uniform vec3 uSkipRings;
uniform vec2 uRingShift;
uniform bool uSolidRing;
uniform bool uCustomInk;
uniform vec3 uControl;
uniform vec3 uColor[4];

float bell(float x, float width) {
  float a = x / width;
  return exp(-a*a);
}

// Integer temporal harmonics make both displacement and its velocity periodic.
vec2 curl(vec2 p, float offset) {
  float t = uPhase + offset;
  vec2 slow = vec2(sin(p.y*4.2 + p.x*2.2 + t),
                   cos(p.x*5.1 - p.y*1.8 - t));
  vec2 detail = vec2(cos(p.y*9.2 - p.x*5.5 - 2.0*t),
                     sin(p.x*9.0 + p.y*8.4 + 2.0*t));
  return slow*.036 + detail*.011;
}

vec3 ramp(float energy) {
  if(uSolidRing) return uColor[0];
  vec3 color = mix(uColor[3]*.72, uColor[2], smoothstep(.04,.43,energy));
  vec3 shoulder = mix(uColor[2], uColor[0], .52);
  color = mix(color,shoulder,smoothstep(.34,.57,energy));
  color = mix(color,uColor[1],smoothstep(.53,.75,energy));
  return mix(color,uColor[0],smoothstep(.77,.99,energy));
}

float waveCount(int source) {
  return source==0 ? uWaveCounts.x : (source==1 ? uWaveCounts.y : uWaveCounts.z);
}

bool ringVisible(int source, int ring) {
  if(uSingleGroup>=0 && uSingleGroup!=source) return false;
  if(uSingleRing>=0) return uSingleRing==source*5+ring;
  float skip=source==0 ? uSkipRings.x : (source==1 ? uSkipRings.y : uSkipRings.z);
  return mod(floor(skip/exp2(float(ring))),2.0)<.5;
}

// Each pulse moves outwards and fades before its age wraps back to zero.
vec3 ripples(vec2 p, float reach, float thickness, float lag, float gain, int source) {
  if(uSingleRing>=0 && (uSingleRing<source*5 || uSingleRing>=source*5+5)) return vec3(0.0);
  float radius = length(p);
  vec2 heading = p/max(radius,.0001);
  float turn = uPhase*0.31830988618 + lag;
  float highlight = .91 + .09*dot(heading, vec2(.54,.84));
  float crest = 0.0;
  float halo = 0.0;
  for (int i=0; i<5; i++) {
    if(!ringVisible(source,i)) continue;
    float age = fract(turn + float(i)/waveCount(source));
    float life = smoothstep(0.0,.13,age)*(1.0-smoothstep(.57,1.0,age));
    // Water ripples gradually lose speed as they spread away from the source.
    float travel = age + .34*age*(1.0-age);
    float ridge = reach*(.026 + .974*travel);
    float delta = radius-ridge;
    float width = thickness*(.62 + .62*age + .36*uControl.y);
    // The soft wake behind the crest is wider than its leading edge.
    float crestWidth = width*(1.0-.42*smoothstep(-width,width,delta));
    float power = life*gain*highlight;
    crest = max(crest,power*bell(delta,crestWidth));
    halo += power*bell(delta+width*.4,width*(2.0 + 1.55*uControl.y));
  }
  float energy = clamp(crest,0.0,1.0);
  vec3 band = ramp(energy)*smoothstep(.002,.88,energy)*.86;
  vec3 haze = mix(uColor[3],uColor[2],.38)*halo*(.075 + .18*uControl.y);
  return band+haze;
}

vec2 rotatePlane(vec2 p, float a) {
  float c=cos(a), s=sin(a);
  return vec2(c*p.x-s*p.y,s*p.x+c*p.y);
}

vec3 edgeWave(vec2 uv, float lower) {
  vec2 edge = vec2(uv.x,mix(1.0-uv.y,uv.y,lower));
  float seed = mix(.27,2.3,lower);
  float centerX = mix(.46,.56,lower);
  vec2 p = edge-vec2(centerX,mix(.362,.347,lower));
  p += curl(p,seed)*uControl.x*1.2;
  p.y += mix(-.058,.085,lower)*p.x;
  p.x *= .54;
  float angle = atan(p.x,max(-p.y,.001));
  float mask = (1.0-smoothstep(.22,.34,edge.y))*exp(-angle*angle*.61);
  return ripples(p,.421,.016,lower*.39,1.04,int(lower))*mask;
}

vec3 extraScene(vec2 uv, vec2 aspect) {
  vec2 p = (uv-.5)*aspect;
  float frameLength = max(aspect.x,aspect.y);
  if(uScene==5) {
    // A shallow overhead camera follows the point where the drop lands.
    vec2 orbit = vec2(.19*cos(uPhase),.14*sin(uPhase));
    vec2 q = rotatePlane(p-orbit,-.35);
    q.y *= 1.37;
    return ripples(q+curl(q,2.2)*uControl.x,.77,.024,.33,1.05,0);
  }
  if(uScene==6) {
    // Grazing across a horizontal surface, with the far side near the horizon.
    vec2 q = p-vec2(.0,.20);
    q /= max(.35,1.0-1.35*q.y);
    q.y *= 4.2;
    q.x += .035*sin(q.y*2.0+uPhase)*uControl.x;
    return ripples(q,1.16,.034,.34,1.04,0);
  }
  if(uScene==7) {
    // Look sideways along a near-vertical plane.
    vec2 q = rotatePlane(p-vec2(.12,-.06),-.28);
    q.y += .26*q.x;
    q /= max(.45,1.0+.94*q.x);
    q.x *= 3.55;
    return ripples(q+curl(q,2.6)*uControl.x,1.07,.028,.43,1.09,0);
  }
  if(uScene==8) {
    // A large, soft close-up with the source still in frame.
    vec2 q = (uv-vec2(.31,.53))*aspect;
    q += curl(q,2.7)*uControl.x*1.95;
    return ripples(q,1.57,.063,.51,1.03,0);
  }
  if(uScene==9) {
    // A curved optical surface bends waves traveling from the far corner.
    vec2 q = (uv-vec2(.96,.92))*aspect;
    q = rotatePlane(q,.83);
    q.y += .39*q.x*q.x;
    q.y *= 1.52;
    q += curl(q,.8)*uControl.x*1.18;
    return ripples(q,frameLength*.84,.037,.67,1.06,0);
  }
  if(uScene==10) {
    vec2 a=(uv-vec2(.50,.72))*aspect;
    vec2 b=(uv-vec2(.26,.37))*aspect;
    vec2 c=(uv-vec2(.75,.35))*aspect;
    vec3 top=ripples(a+curl(a,.5)*uControl.x,.51,.018,.0,.88,0);
    vec3 left=ripples(b+curl(b,1.8)*uControl.x,.51,.018,.27,.89,1);
    vec3 right=ripples(c+curl(c,3.3)*uControl.x,.51,.018,.52,.89,2);
    return max(top,max(left,right))+.16*(top+left+right);
  }
  if(uScene==11) {
    // Two opposite banks launch mostly horizontal waves into the frame.
    vec2 a=vec2(uv.x+.105,(uv.y-.65)*aspect.y*.59);
    vec2 b=vec2(1.105-uv.x,(uv.y-.35)*aspect.y*.59);
    a += curl(a,.2)*uControl.x;
    b += curl(b,2.3)*uControl.x;
    vec3 left=ripples(a,.77,.021,.14,.99,0);
    vec3 right=ripples(b,.77,.021,.54,.99,1);
    return max(left,right)+.38*min(left,right);
  }
  if(uScene==12) {
    // One wave appears on a pair of angled planes separated by a dark fold.
    vec2 q = rotatePlane(p,.34);
    float side = q.y;
    q.y = abs(q.y) - .23;
    q.x += .28*q.y + .21*min(side,0.0);
    q.y *= 1.82;
    q += curl(q,1.4)*uControl.x;
    float darkFold = smoothstep(.005,.095,abs(side));
    float falloff = mix(.70,1.0,smoothstep(-.025,.025,side));
    return ripples(q,.83,.026,.25,1.04,side<0.0?1:0)*darkFold*falloff;
  }
  if(uScene==13) {
    // A tilted cross section gives the wavefronts softly rounded corners.
    vec2 q = rotatePlane(p-vec2(-.045,.02),.72);
    q.y *= 1.22;
    q += curl(q,2.8)*uControl.x;
    float roundedDiamond = pow(dot(pow(abs(q),vec2(1.34)),vec2(1.0)),1.0/1.34);
    q *= roundedDiamond/max(length(q),.0001);
    return ripples(q,.83,.022,.36,1.04,0);
  }
  vec2 q=p-vec2(.04,-.025);
  float distanceFromEye = length(q);
  q=rotatePlane(q,3.8*distanceFromEye+.32*sin(uPhase));
  q.y *= 1.72;
  q += curl(q,3.6)*uControl.x*1.44;
  return ripples(q,.95,.029,.49,1.08,0);
}

// Layered, diffused ribbons drawn from the reference compositions.
vec3 ribbonInk(vec3 color, float intensity) {
  if(uSolidRing) return uColor[0]*intensity;
  return (uSingleRing>=0 && uCustomInk ? ramp(.41+.58*clamp(intensity,0.0,1.0)) : color)*intensity;
}

vec3 moltenCanopy(vec2 uv) {
  vec2 p=vec2(uv.x,1.0-uv.y);
  p += curl(p*1.1,.56)*(.22+uControl.x*.64);
  float t=uPhase;
  float spine=.087+.039*sin(5.5*p.x+1.0+.28*sin(t))
                   +.022*sin(11.4*p.x+1.2+.39*cos(t));
  spine += .115*bell(p.x-.04,.155) + .042*bell(p.x-.88,.18);
  float split=bell(p.x-.18,.17)*bell(p.y-.165-.022*cos(t),.093);
  float width=.064+.033*bell(p.x-.10,.23)+.015*sin(8.1*p.x+1.3);
  float d=abs(p.y-spine)/width - split*.38;
  float mask=1.0-smoothstep(.20,.31,p.y);
  float softness=.13 + .14*uControl.y;
  vec3 light=vec3(0.0);
  for(int i=0;i<5;i++){
    if(!ringVisible(0,i)) continue;
    float f=float(4-i);
    float edge=2.36-.45*f;
    float layer=1.0-smoothstep(edge-.48,edge+softness,d);
    if(f<4.0) layer*=smoothstep(edge-.91,edge-.46,d);
    float strength=layer*mask;
    vec3 tint=uColor[0];
    if(f==0.0) tint=uColor[3]*.53;
    if(f==1.0) tint=uColor[1]*.94;
    if(f==2.0) tint=uColor[2]*.89;
    if(f==3.0) tint=mix(uColor[2],uColor[0],.65);
    light+=ribbonInk(tint,strength);
  }
  float baseGlow=bell(p.y-.975,.13)*(.06+.025*sin(t))*bell(p.x-.66,.83);
  if(uSingleRing<0 && ringVisible(0,0)) light+=uColor[3]*baseGlow;
  return light*.93;
}

vec3 diagonalSheets(vec2 uv) {
  vec2 p=vec2(uv.x,1.0-uv.y);
  vec2 q=p-vec2(.55,.215);
  q+=curl(q,.84)*(.12+uControl.x*.56);
  q=rotatePlane(q,.48+.025*cos(uPhase));
  q.y+=.22*q.x*q.x;
  q*=vec2(.72,2.55);
  float radius=length(q);
  float fade=1.0-smoothstep(.39,.55,p.y);
  vec3 light=vec3(0.0);
  for(int i=0;i<5;i++){
    if(!ringVisible(0,i)) continue;
    float f=float(i);
    float ridge=.155+.177*f+.022*sin(uPhase+.79*f);
    float delta=radius-ridge;
    float width=.029+.009*f+.007*uControl.y;
    float haze=bell(delta,width*(2.1+uControl.y));
    float film=bell(delta,width);
    float inner=bell(delta+width*.84,width*.55);
    vec3 core=i==3 ? uColor[0] : mix(uColor[1],uColor[2],.18+.16*sin(f*1.6));
    vec3 filmColor=mix(uColor[3],uColor[2],smoothstep(.18,.77,max(film,inner*.84)));
    filmColor=mix(filmColor,core,smoothstep(.40,.88,film));
    vec3 wave=filmColor*max(film*.87,haze*.51);
    light+=uSingleRing>=0 && uCustomInk ? ribbonInk(core,max(film,haze*.51)) : wave;
  }
  return light*fade;
}

vec3 softCrescents(vec2 uv, float lower) {
  vec2 p=vec2(uv.x,mix(1.0-uv.y,uv.y,lower));
  vec2 q=p-vec2(.50+.009*sin(uPhase+lower*2.0),.324);
  q+=curl(q,.9+lower)*(.085+uControl.x*.28);
  q.x*=.55;
  float radius=length(q);
  float angle=atan(q.x,max(-q.y,.0001));
  float facing=1.0-smoothstep(.28,.337,p.y);
  vec3 light=vec3(0.0);
  for(int i=0;i<5;i++){
    if(!ringVisible(int(lower),i)) continue;
    float f=float(i);
    float ridge=.056+.056*f+.02*(5.0-waveCount(int(lower)))+.009*sin(uPhase+f*.62+lower*2.6);
    float width=.009+.0025*f+.004*uControl.y;
    float delta=radius-ridge;
    float spread=exp(-angle*angle*(2.0-f*.25));
    float film=bell(delta,width)*spread;
    float haze=bell(delta,width*(2.05+uControl.y))*spread;
    float gain=.31+.17*f;
    vec3 core=mix(uColor[1],uColor[0],smoothstep(2.9,4.0,f)*pow(spread,5.0)*.86);
    vec3 lightColor=mix(uColor[3],uColor[2],smoothstep(.23,.73,film));
    lightColor=mix(lightColor,core,smoothstep(.44,.90,film));
    vec3 wave=lightColor*max(film*.94,haze*.65);
    light+=(uSingleRing>=0 && uCustomInk ? ribbonInk(core,max(film,haze*.57)) : wave)*gain;
  }
  return light*facing;
}

vec3 scene(vec2 uv) {
  if(uScene==15) return moltenCanopy(uv);
  if(uScene==16) return diagonalSheets(uv);
  if(uScene==17) return softCrescents(uv,0.0)+softCrescents(uv,1.0);

  // Aspect-correct coordinates keep circles round in both export orientations.
  vec2 aspect = uResolution/min(uResolution.x,uResolution.y);
  if(uScene==0) {
    return edgeWave(uv,0.0)+edgeWave(uv,1.0);
  }
  if(uScene==1) {
    vec2 p=(uv-vec2(.50,.51))*aspect;
    p += curl(p,.4)*uControl.x*.86;
    vec3 waves = ripples(p,.68,.023,.05,1.08,0);
    return waves*(1.0-smoothstep(.38,.70,length(p)));
  }
  if(uScene==2) {
    vec2 p=rotatePlane((uv-vec2(.47,.48))*aspect,.53);
    p += curl(p,1.7)*uControl.x;
    // A perspective-compressed surface widens gently toward the foreground.
    p /= max(.58,1.0-.78*p.y);
    p.y *= 2.45;
    return ripples(p,.94,.028,.23,1.09,0);
  }
  if(uScene==3) {
    vec2 p=(uv-vec2(-.12,.12))*aspect;
    p += curl(p,3.0)*uControl.x*1.42;
    p = rotatePlane(p,-.21);
    p.y *= .81;
    float reach = mix(.98,1.49,step(1.01,aspect.x));
    return ripples(p,reach,.033,.42,1.13,0);
  }
  if(uScene>=5) return extraScene(uv,aspect);
  vec2 a=(uv-vec2(.30,.67))*aspect;
  vec2 b=(uv-vec2(.69,.33))*aspect;
  a += curl(a,.1)*uControl.x*.94;
  b += curl(b,3.3)*uControl.x*.94;
  vec3 first=ripples(a,.57,.019,.12,.94,0);
  vec3 second=ripples(b,.57,.019,.46,.94,1);
  return max(first,second)+.46*min(first,second);
}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*.1031);
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}

void main() {
  vec2 uv = gl_FragCoord.xy/uResolution;
  vec3 base = mix(vec3(.065,.065,.075),uColor[3]*.30,.62);
  float vignette = dot(uv-.5, uv-.5);
  base -= vignette*.032;
  if(uSingleRing>=0 || uSingleGroup>=0) {
    gl_FragColor = vec4(clamp((1.0-base)*scene(uv-uRingShift),0.0,1.0),0.0);
    return;
  }
  vec3 light = scene(uv);
  vec3 color = base + (1.0-base)*light;
  // Blend two offset grain fields with a periodic envelope, avoiding a hard cut.
  vec2 pixel = floor(uv*vec2(740.0,1250.0));
  float n = mix(hash(pixel),hash(pixel+vec2(178.0,323.0)),.5+.5*sin(uPhase*5.0));
  float fine = hash(floor(gl_FragCoord.xy)+vec2(61.0,22.0));
  color += (.62*n+.38*fine-.5)*(.010 + uControl.z*.14) * (.62 + min(length(light),.65));
  gl_FragColor = vec4(clamp(color,0.0,1.0),1.0);
}`;

function renderer(target) {
  const gl = target.getContext('webgl', {alpha:false, antialias:false, depth:false, preserveDrawingBuffer:true});
  if (!gl) throw new Error('当前浏览器无法启动 WebGL，请用启用硬件加速的 Chrome 或 Edge 打开。');
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const vertex = shader(gl.VERTEX_SHADER,'attribute vec2 p; void main(){gl_Position=vec4(p,0.,1.);}');
  const frag = shader(gl.FRAGMENT_SHADER,fragment);
  gl.attachShader(program,vertex);
  gl.attachShader(program,frag);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(frag);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program,'p');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
  const uniform = name => gl.getUniformLocation(program,name);
  const resolution = uniform('uResolution'), time = uniform('uPhase');
  const control = uniform('uControl'), palette = uniform('uColor[0]');
  const scene = uniform('uScene');
  const single = uniform('uSingleRing'), skip = uniform('uSkipRings');
  const group = uniform('uSingleGroup'), counts = uniform('uWaveCounts');
  const shift = uniform('uRingShift'), solid = uniform('uSolidRing'), custom = uniform('uCustomInk');
  gl.blendFunc(gl.ONE,gl.ONE);
  return {
    render(fraction, rgb, values, template, edits=[], inspect=false, layouts=[]) {
      if (gl.isContextLost()) throw new Error('WebGL 已中断，请刷新页面后重试。');
      gl.viewport(0,0,target.width,target.height);
      gl.uniform2f(resolution,target.width,target.height);
      gl.uniform1f(time,fraction*Math.PI*2);
      gl.uniform3fv(control,values);
      gl.uniform1i(scene,template);
      const countsForDraw=[0,1,2].map(index=>layouts[index]?.count || 5);
      const masks=countsForDraw.map(count=>32-(1<<count));
      for(const {index} of edits) masks[Math.floor(index/5)] |= 1<<(index%5);
      const movedGroups=inspect ? [] : layouts.flatMap((layout,index)=>layout.offset ? [{index,offset:layout.offset}] : []);
      const baseMasks=inspect ? [31,31,31] : masks.slice();
      for(const {index} of movedGroups) baseMasks[index]=31;
      gl.disable(gl.BLEND);
      gl.uniform1i(single,-1);
      gl.uniform1i(group,-1);
      gl.uniform1i(solid,0);
      gl.uniform1i(custom,0);
      gl.uniform3fv(counts,countsForDraw);
      gl.uniform3fv(skip,baseMasks);
      gl.uniform3fv(palette,rgb);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if(!movedGroups.length && !edits.length) return;
      gl.enable(gl.BLEND);
      gl.uniform3fv(skip,masks);
      for(const moved of movedGroups) {
        gl.uniform1i(group,moved.index);
        gl.uniform2fv(shift,moved.offset);
        gl.drawArrays(gl.TRIANGLES,0,3);
      }
      gl.uniform1i(group,-1);
      for(const edit of edits) {
        gl.uniform1i(single,edit.index);
        gl.uniform1i(solid,Number(edit.solid));
        gl.uniform1i(custom,Number(Boolean(edit.palette)));
        gl.uniform2fv(shift,edit.offset);
        gl.uniform3fv(palette,edit.palette || rgb);
        gl.drawArrays(gl.TRIANGLES,0,3);
      }
      gl.disable(gl.BLEND);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
}

