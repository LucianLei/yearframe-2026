'use strict';

const el = id => document.getElementById(id);
const canvas = el('frame');
const ctx = canvas.getContext('2d');
const aurora = document.createElement('canvas');
let glow;
try { glow = renderer(aurora); } catch (error) { console.warn(error.message); }

const sections = {
  photo: { title:'年度照片', icon:'▧', hint:'拼贴与动效', import:'导入照片', accept:'image/*' },
  video: { title:'年度视频', icon:'▷', hint:'片段与背景', import:'导入视频', accept:'video/*' },
  music: { title:'年度音乐', icon:'♫', hint:'推荐与歌词', import:'导入封面', accept:'image/*' }
};
const keys = Object.keys(sections);
const palettes = {
  mint:[225,255,238,121,188,58,56,112,251,105,72,221],
  violet:[242,225,255,177,96,246,77,112,251,83,53,198],
  amber:[255,237,211,230,143,70,255,86,113,135,70,219]
};
const ratios = {wide:[1280,720],portrait:[720,1280],square:[960,960]};
const sceneNames = {0:'上下绽放',1:'俯视圆波',3:'贴边特写',17:'双端柔波'};
const starter = options => ({
  title:'', note:'', artist:'', time:8, scene:'0', palette:'violet', light:72, speed:75,
  motion:'drift', layout:'collage', mosaicGap:0, textX:0, textY:0, textSize:100, assets:[], ...options
});
const example = (id, name, src) => ({id,name,src,kind:'image',x:0,y:0,scale:1,angle:0});
let project = {
  name:'我的 2026 年度回顾', ratio:'wide',
  chapters:{
    photo:starter({layout:'mosaic',title:'今年的这几帧',note:'有些瞬间，值得再看一遍。',assets:[
      example('coast','示例 · 原野','coast.jpg'),example('dawn','示例 · 夜色','dawn.jpg'),
      example('city','示例 · 城市','city.jpg'),example('lake','示例 · 湖面','lake.jpg'),
      example('field','示例 · 清晨','field.jpg'),example('mountain','示例 · 山谷','mountain.jpg')
    ]}),
    video:starter({title:'相册里有声音的几秒',note:'',palette:'mint'}),
    music:starter({title:'写给 2026 的歌',artist:'歌手 · 专辑',note:'把这首歌，留在这一年。',scene:'17',palette:'amber',assets:[example('cover','示例 · 专辑封面','dawn.jpg')]})
  }
};
let chapter = 'photo', current = 0, playing = false, present = false, exporting = false;
let selection = null, drag = null, visibleClip = null, previous = 0, toastTimer;
let db, saveTimer, activeVideo = null, lastMediaTime = -1;
const media = new Map();
const audio = new Audio();
audio.preload = 'auto';
let audioContext, audioOutput, musicSource;
const clipSources = new WeakMap();
const active = () => project.chapters[chapter];
const picked = () => active().assets.find(item => item.id === selection);
const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const displayTime = t => Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0');

function notify(message, persistent = false) {
  clearTimeout(toastTimer);
  el('notice').textContent = message;
  el('notice').hidden = false;
  if (!persistent) toastTimer = setTimeout(() => { el('notice').hidden = true; }, 3300);
}

function openDraft() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('yearframe-studio',1);
    request.onupgradeneeded = () => request.result.createObjectStore('draft');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      const read = db.transaction('draft').objectStore('draft').get('project');
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    };
  });
}

function saveNow() {
  if (!db) { el('save-status').textContent = '仅本次编辑'; return; }
  try {
    const tx = db.transaction('draft','readwrite');
    tx.objectStore('draft').put(project,'project');
    tx.oncomplete = () => { el('save-status').textContent = '已保存在本机'; };
    tx.onerror = () => { el('save-status').textContent = '本机保存失败'; };
  } catch { el('save-status').textContent = '本机保存失败'; }
}

function save() {
  el('save-status').textContent = '正在保存…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow,180);
}
addEventListener('pagehide', () => { if (saveTimer) saveNow(); });

function loadItem(item) {
  if (media.has(item.id)) return media.get(item.id);
  const source = item.blob ? URL.createObjectURL(item.blob) : item.src;
  const node = item.kind === 'video' ? document.createElement('video') : new Image();
  const entry = { node, source };
  media.set(item.id,entry);
  node.addEventListener('error', () => {
    entry.failed = true;
    notify('无法打开素材「' + item.name + '」。请检查文件格式。');
    updateTimeline();
  });
  if (item.kind === 'video') {
    node.playsInline = true;
    node.preload = 'auto';
    node.addEventListener('loadedmetadata', () => {
      if (!Number.isFinite(node.duration)) return;
      item.duration = node.duration;
      const minimum = Math.min(.1,node.duration);
      item.start = clamp(item.start ?? 0,0,node.duration-minimum);
      item.end = clamp(item.end ?? node.duration,item.start+minimum,node.duration);
      if (active().assets.includes(item)) {
        updateTimeline();
        if (item === picked()) renderInspector();
      }
      save();
    });
  }
  node.src = source;
  return entry;
}

function release(item) {
  const entry = media.get(item.id);
  if (!entry) return;
  if (item.kind === 'video') entry.node.pause();
  if (item.blob) URL.revokeObjectURL(entry.source);
  media.delete(item.id);
}

function reel() {
  let offset = 0;
  return active().assets.filter(item => item.duration && !media.get(item.id)?.failed).map(item => {
    const length = item.end - item.start;
    const clip = { item, offset, length };
    offset += length;
    return clip;
  });
}
function total() {
  if (chapter !== 'video') return Number(active().time);
  return reel().reduce((seconds,clip) => seconds + clip.length,0);
}

function mosaicPages() {
  const config = project.chapters.photo;
  const count = config.assets.length;
  const pages = Math.max(1,Math.ceil(count/5));
  const size = Math.ceil(count/pages);
  const length = config.time/pages;
  return Array.from({length:pages},(_,i) => ({
    index:i, item:{id:'mosaic-'+i,name:'拼图 '+(i+1)}, offset:i*length, length,
    assets:config.assets.slice(i*size,(i+1)*size)
  }));
}

const isMosaic = () => chapter === 'photo' && active().layout === 'mosaic';

function currentMosaic() {
  const pages = mosaicPages();
  return pages[Math.min(pages.length-1,Math.floor(current/pages[0].length))];
}

function currentClip() {
  const clips = reel();
  return clips.find(clip => current < clip.offset + clip.length) || clips.at(-1);
}

function configureAudio() {
  if (audio.dataset.url) URL.revokeObjectURL(audio.dataset.url);
  audio.pause();
  const blob = project.chapters.music.audio?.blob;
  if (blob) {
    audio.dataset.url = URL.createObjectURL(blob);
    audio.src = audio.dataset.url;
  } else {
    delete audio.dataset.url;
    audio.removeAttribute('src');
    audio.load();
  }
}

function wireAudio(node) {
  if (!audioContext) {
    audioContext = new AudioContext();
    audioOutput = audioContext.createMediaStreamDestination();
  }
  let source = node === audio ? musicSource : clipSources.get(node);
  if (!source) {
    source = audioContext.createMediaElementSource(node);
    source.connect(audioContext.destination);
    source.connect(audioOutput);
    if (node === audio) musicSource = source;
    else clipSources.set(node,source);
  }
}

function syncMedia(force = false) {
  let video = null;
  if (chapter === 'video') {
    const clip = currentClip();
    if (clip) {
      video = loadItem(clip.item).node;
      const position = clip.item.start + clamp(current-clip.offset,0,Math.max(0,clip.length-.015));
      if (video.readyState > 0 && (force || video !== activeVideo || Math.abs(video.currentTime-position) > .45)) {
        if (Math.abs(video.currentTime-position) > .025) video.currentTime = position;
      }
    }
  }
  if (activeVideo && activeVideo !== video) activeVideo.pause();
  activeVideo = video;
  if (video) {
    if (playing && video.paused && !video.seeking) video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
  }
  if (chapter === 'music' && audio.dataset.url) {
    const position = Number.isFinite(audio.duration) ? Math.min(current,audio.duration) : current;
    if (force && audio.readyState && Math.abs(audio.currentTime-position) > .04) audio.currentTime = position;
    if (playing && audio.paused && !audio.ended && lastMediaTime !== current) audio.play().catch(() => {});
    if (!playing && !audio.paused) audio.pause();
  } else if (!audio.paused) audio.pause();
  lastMediaTime = current;
}

function durationLabel() {
  const limit = total();
  el('seek').max = limit || 0;
  el('seek').value = Math.min(current,limit);
  el('time').textContent = displayTime(current) + ' / ' + displayTime(limit);
  return limit;
}

function updateTimeline() {
  const limit = durationLabel();
  el('timeline-label').textContent = chapter === 'video' ? (reel().length + ' 个片段') :
    isMosaic() ? mosaicPages().length + ' 组拼图 · ' + limit + ' 秒' : limit + ' 秒';
  el('play').disabled = !limit;
  el('seek').disabled = !limit;
  const items = chapter === 'video' ? reel() : isMosaic() ? mosaicPages() : [{item:{id:'scene',name:sections[chapter].title},length:limit,offset:0}];
  el('track').innerHTML = items.map(clip =>
    '<button class="clip" style="flex:' + (clip.length || 1) + '" data-goto="' + clip.offset + '" data-id="' + escape(clip.item.id) + '" title="' + escape(clip.item.name) + '">' +
    escape(clip.item.name) + ' · ' + Number(clip.length.toFixed(1)) + 's</button>'
  ).join('');
  updateClip();
}

function updateClip() {
  visibleClip = chapter === 'video' ? currentClip()?.item.id : isMosaic() ? currentMosaic().item.id : 'scene';
  for (const clip of el('track').children) clip.classList.toggle('current',clip.dataset.id === visibleClip);
}

function renderAssets() {
  const info = sections[chapter];
  el('drop').querySelector('span').textContent = info.import;
  el('files').accept = info.accept;
  el('files').multiple = chapter !== 'music';
  el('assets').innerHTML = active().assets.map(item => {
    const thumb = item.kind === 'image' ? '<img class="thumb" alt="" src="' + escape(loadItem(item).source) + '">' : '<span class="thumb" aria-hidden="true">▷</span>';
    return '<li class="asset' + (selection === item.id ? ' active' : '') + '"><button class="asset-select" data-select="' + escape(item.id) +
      '" title="' + escape(item.name) + '">' + thumb + '<span>' + escape(item.name) + '</span></button><button class="icon" data-remove="' +
      escape(item.id) + '" title="移除素材" aria-label="移除 ' + escape(item.name) + '">×</button></li>';
  }).join('');
}

function field(label, key, type, value, attributes = '', className = '') {
  const input = type === 'textarea' ? '<textarea data-field="' + key + '">' + escape(value) + '</textarea>' :
    '<input type="' + type + '" data-field="' + key + '" value="' + escape(value) + '" ' + attributes + '>';
  return '<label class="' + className + '">' + label + input + '</label>';
}
function select(label, key, value, options) {
  return '<label>' + label + '<select data-field="' + key + '">' + Object.entries(options).map(([k,v]) =>
    '<option value="' + k + '"' + (k === String(value) ? ' selected' : '') + '>' + escape(v) + '</option>').join('') + '</select></label>';
}
function section(title, content) { return '<section><h3>' + title + '</h3>' + content + '</section>'; }

function renderInspector() {
  const config = active();
  const item = picked();
  const fields = field(chapter === 'music' ? '歌曲 / 专辑' : '标题','title','text',config.title,'maxlength="100"') +
    (chapter === 'music' ? field('歌手 / 推荐语','artist','text',config.artist,'maxlength="100"') : '') +
    field(chapter === 'music' ? '歌词 / 文案，每行一句' : '说明文字','note','textarea',config.note);
  const layout = chapter === 'photo' ? select('照片构图','layout',config.layout,{mosaic:'回忆拼图',collage:'错落拼贴',grid:'整齐网格',hero:'单张为主'}) +
    (isMosaic() ? field('拼图间距','mosaicGap','range',config.mosaicGap ?? 0,'min="0" max="18" step="1"') : '') : '';
  const clipFields = item && chapter === 'video' && item.duration ?
    '<div class="fields">' + field('起点（秒）','clip-start','number',Number(item.start.toFixed(2)),'min="0" step=".1"') +
    field('终点（秒）','clip-end','number',Number(item.end.toFixed(2)),'min=".1" step=".1"') + '</div>' : '';
  const itemFields = item ? section(escape(item.name),
    '<div class="fields">' + field('缩放','item-scale','range',isMosaic() ? Math.max(1,item.scale) : item.scale,isMosaic() ? 'min="1" max="3" step=".01"' : 'min=".3" max="3" step=".01"') +
    field('旋转','item-angle','range',item.angle,'min="-35" max="35" step="1"') + '</div>' + clipFields +
    '<div class="row-actions"><button class="button" data-action="earlier">前移</button><button class="button" data-action="later">后移</button><button class="button" data-action="reset">复位</button></div>') : '';
  const audioFields = chapter === 'music' ? section('音频',
    '<div class="row-actions"><button class="button" data-action="audio">' + (config.audio ? '更换音频' : '添加音频') +
    '</button>' + (config.audio ? '<button class="button" data-action="remove-audio">移除</button>' : '') + '</div>' +
    (config.audio ? '<p>' + escape(config.audio.name) + '</p>' : '')) : '';
  el('mode-label').textContent = item ? '素材图层' : selection === 'text' ? '文字图层' : '画面';
  el('inspector').innerHTML = section('文字',fields + field('文字大小','textSize','range',config.textSize,'min="55" max="150"')) +
    itemFields + section('构图与动画',layout + select('前景动效','motion',config.motion,{drift:'轻微漂浮',zoom:'慢推近',fade:'淡入',none:'静止'}) +
      (chapter === 'video' ? '' : field('时长（秒）','time','number',config.time,'min="2" max="60" step="1"'))) +
    section('Afterglow 背景',select('光环场景','scene',config.scene,sceneNames) +
      select('色调','palette',config.palette,{violet:'紫罗兰',mint:'青绿色',amber:'琥珀色'}) +
      '<div class="fields">' + field('亮度','light','range',config.light,'min="0" max="100"') +
      field('速度','speed','range',config.speed,'min="0" max="180"') + '</div>') + audioFields;
}

function layoutStudio() {
  el('chapters').innerHTML = keys.map(key => {
    const info = sections[key];
    return '<button class="chapter" data-chapter="' + key + '" aria-current="' + (chapter === key) +
      '"><span class="symbol" aria-hidden="true">' + info.icon + '</span><span><b>' + info.title + '</b><small>' + info.hint + '</small></span></button>';
  }).join('');
  el('work-title').textContent = sections[chapter].title;
  updateHint();
  [canvas.width,canvas.height] = ratios[project.ratio];
  el('ratio').value = project.ratio;
  el('stage').dataset.ratio = project.ratio;
  aurora.width = Math.round(canvas.width/2);
  aurora.height = Math.round(canvas.height/2);
  renderAssets();
  renderInspector();
  updateTimeline();
}

function updateHint() {
  el('move-hint').textContent = isMosaic() ? '拖动照片调整格内裁切' : '点击画面选择图层，拖动调整位置';
}

function seekToPhoto(id) {
  if (!isMosaic()) return;
  const page = mosaicPages().find(group => group.assets.some(asset => asset.id === id));
  if (page && page.index !== currentMosaic().index) seek(page.offset+.001);
}

function setSelected(id) {
  selection = id;
  renderAssets();
  renderInspector();
}

function changeChapter(key, autoplay = false) {
  setPlaying(false);
  chapter = key;
  current = 0;
  selection = null;
  for (const item of active().assets) loadItem(item);
  layoutStudio();
  seek(0);
  if (autoplay) setPlaying(true);
}

function setPlaying(value) {
  playing = value && total() > 0;
  el('play').textContent = playing ? 'Ⅱ' : '▶';
  el('play').setAttribute('aria-label',playing ? '暂停' : '播放');
  el('show-play').textContent = playing ? '暂停' : '播放';
  syncMedia(true);
}

function seek(target) {
  current = clamp(target,0,total());
  durationLabel();
  updateClip();
  syncMedia(true);
}

function chooseFiles(list) {
  const accepted = Array.from(list).filter(file => file.type.startsWith(sections[chapter].accept.split('/')[0] + '/'));
  const config = active();
  if (!accepted.length) { notify(chapter === 'video' ? '请选择视频文件。' : '请选择图片文件。'); return; }
  if (chapter === 'music' || (chapter === 'photo' && config.assets.every(item => !item.blob))) {
    config.assets.forEach(release);
    config.assets = [];
  }
  const newItems = (chapter === 'music' ? accepted.slice(0,1) : accepted).map(blob => ({
    id:crypto.randomUUID?.() ?? String(Date.now()+Math.random()), name:blob.name,
    blob, x:0, y:0, angle:0, scale:1, kind:chapter === 'video' ? 'video' : 'image'
  }));
  config.assets.push(...newItems);
  newItems.forEach(loadItem);
  setSelected(newItems[0].id);
  seekToPhoto(newItems[0].id);
  updateTimeline();
  save();
}

const hit = [];
let textHit;
let lastFrame = 0;

function rounded(x,y,w,h,r) {
  ctx.beginPath();
  ctx.roundRect(x,y,w,h,Math.min(r,w/2,h/2));
}

function background(now,w,h,config) {
  ctx.fillStyle = '#0c0c17';
  ctx.fillRect(0,0,w,h);
  const life = exporting || present ? current : now/1000;
  const fraction = ((life * config.speed / 100 / 9) % 1 + 1) % 1;
  ctx.save();
  ctx.globalAlpha = config.light/100;
  if (glow) {
    try {
      const colors = palettes[config.palette].map(color => color/255);
      glow.render(fraction,colors,[.72,.8,.24],Number(config.scene));
      ctx.drawImage(aurora,0,0,w,h);
    } catch { glow = null; }
  }
  if (!glow) {
    const gradient = ctx.createRadialGradient(w*.5,h*.5,0,w*.5,h*.5,Math.hypot(w,h)*.54);
    const stops = [0,.29,.36,.41,.54,.62,.69,.84,.94,1];
    const [r,g,b] = palettes[config.palette].slice(3,6);
    stops.forEach((stop,i) => gradient.addColorStop(clamp(stop+(i && i < 9 ? Math.sin(fraction*2*Math.PI)*.017 : 0),0,1),
      i%3 === 2 ? 'rgba('+r+','+g+','+b+',.66)' : 'rgba(16,14,30,.4)'));
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,w,h);
  }
  ctx.restore();
  const shade = ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,'#130c2600');
  shade.addColorStop(1,'#0d0b1ac7');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,w,h);
}

function drawCover(node,x,y,w,h,fit = 'cover') {
  const sourceW = node.videoWidth || node.naturalWidth;
  const sourceH = node.videoHeight || node.naturalHeight;
  if (!sourceW || !sourceH || (node instanceof HTMLVideoElement && node.readyState < 2)) return false;
  const scale = fit === 'contain' ? Math.min(w/sourceW,h/sourceH) : Math.max(w/sourceW,h/sourceH);
  const dw = sourceW*scale, dh = sourceH*scale;
  ctx.drawImage(node,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
  return true;
}

function drawAsset(item,rect,now,w,h,small) {
  const config = active();
  const phase = Math.sin(current*1.7 + rect[0]*3) - Math.sin(rect[0]*3);
  const [cx,cy,rw,rh,angle=0] = rect;
  const x = w*(cx+item.x), y = h*(cy+item.y)+(config.motion === 'drift' ? phase*small*.012 : 0);
  const zoom = config.motion === 'zoom' ? 1+Math.min(current/Math.max(total(),1),1)*.13 : 1;
  const width = rw*w*item.scale*zoom, height = rh*h*item.scale*zoom;
  const radians = (angle+Number(item.angle))*Math.PI/180;
  const node = loadItem(item).node;
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(radians);
  if (config.motion === 'fade') ctx.globalAlpha = .18+.82*clamp(current/.8,0,1);
  rounded(-width/2,-height/2,width,height,small*.022);
  ctx.shadowColor = '#07051099';
  ctx.shadowBlur = small*.04;
  ctx.shadowOffsetY = small*.012;
  ctx.fillStyle = '#27213a';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip();
  drawCover(node,-width/2,-height/2,width,height,chapter === 'video' ? 'contain' : 'cover');
  ctx.restore();
  ctx.lineWidth = Math.max(2,small*(selection === item.id && !present && !exporting ? .006 : .0025));
  ctx.strokeStyle = selection === item.id && !present && !exporting ? '#c9b4ff' : '#ffffff7a';
  ctx.stroke();
  ctx.restore();
  hit.push({id:item.id,x,y,width,height,radians});
}

function photoRects(layout,count,w,h) {
  if (count === 1) return [[.5,.39,.77,.59,0]];
  if (layout === 'collage' && count === 3) return [[.29,.38,.39,.45,-9],[.50,.34,.32,.53,7],[.72,.43,.33,.40,-6]];
  if (layout === 'collage' && count === 2) return [[.35,.37,.48,.53,-8],[.67,.41,.42,.46,8]];
  if (layout === 'hero') {
    const width = Math.min(.14,.82/(count-1));
    return [[.5,.33,.78,.48,0], ...Array.from({length:count-1},(_,i) => [.5+(i-(count-2)/2)*width,.64,width*.9,.12,0])];
  }
  const columns = Math.ceil(Math.sqrt(count*(w>h ? 1.5 : 1)));
  const rows = Math.ceil(count/columns);
  return Array.from({length:count},(_,i) => [
    .08+(.5+i%columns)*.84/columns, .08+(.5+Math.floor(i/columns))*.62/rows,
    .8/columns,.58/rows,layout === 'collage' ? (i%2 ? 5 : -5) : 0
  ]);
}

function mosaicRects(count,index,portrait) {
  const patterns = {
    0:[[0,0,1,1]],
    1:[[0,0,.65,1],[.65,0,.35,1]],
    2:[[0,0,.51,1],[.51,0,.49,.56],[.51,.56,.49,.44]],
    3:[[0,0,.38,.57],[.38,0,.62,.57],[0,.57,.57,.43],[.57,.57,.43,.43]],
    4:[[0,0,.24,.57],[.24,0,.31,.57],[.55,0,.45,.57],[0,.57,.58,.43],[.58,.57,.42,.43]],
    5:[[0,0,.27,.55],[.27,0,.26,.55],[.53,0,.47,.55],[0,.55,.23,.45],[.23,.55,.52,.45],[.75,.55,.25,.45]]
  };
  return patterns[count].map(([x,y,w,h]) => {
    const left = index%2 ? 1-x-w : x;
    return portrait ? [y,left,h,w] : [left,y,w,h];
  });
}

function mosaicImage(item,x,y,w,h,small,phase) {
  const node = loadItem(item).node;
  ctx.fillStyle = '#211932bb';
  ctx.fillRect(x,y,w,h);
  const sourceW = node.naturalWidth, sourceH = node.naturalHeight;
  if (!sourceW || !sourceH) return;
  const angle = Number(item.angle)*Math.PI/180;
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const rotatedW = w*cos+h*sin, rotatedH = h*cos+w*sin;
  const motion = active().motion;
  const drift = motion === 'drift' ? (Math.sin(phase*Math.PI)*.025) : 0;
  const zoom = motion === 'zoom' ? phase*.12 : motion === 'drift' ? .055 : 0;
  const panX = (item.x+drift)*canvas.width;
  const panY = item.y*canvas.height;
  const scale = Math.max(rotatedW/sourceW,rotatedH/sourceH)*(Math.max(1,item.scale)+zoom);
  const dw = sourceW*scale, dh = sourceH*scale;
  const u = clamp(panX*Math.cos(angle)+panY*Math.sin(angle),-(dw-rotatedW)/2,(dw-rotatedW)/2);
  const v = clamp(-panX*Math.sin(angle)+panY*Math.cos(angle),-(dh-rotatedH)/2,(dh-rotatedH)/2);
  ctx.save();
  ctx.translate(x+w/2,y+h/2);
  ctx.rotate(angle);
  ctx.drawImage(node,u-dw/2,v-dh/2,dw,dh);
  ctx.restore();
  if (selection === item.id && !present && !exporting) {
    ctx.strokeStyle = '#c9b4ff';
    ctx.lineWidth = small*.006;
    ctx.strokeRect(x+ctx.lineWidth/2,y+ctx.lineWidth/2,w-ctx.lineWidth,h-ctx.lineWidth);
  }
}

function mosaicText(config,x,y,w,h,small) {
  const colors = palettes[config.palette];
  const r = Math.round(colors[9]*.30+10), g = Math.round(colors[10]*.30+10), b = Math.round(colors[11]*.30+10);
  ctx.fillStyle = 'rgba('+r+','+g+','+b+',.85)';
  ctx.fillRect(x,y,w,h);
  if (!config.title.trim() && !config.note.trim()) return;
  const font = Math.min(small*.072*config.textSize/100,w*.19,h*.30);
  const subfont = Math.min(font*.49,small*.036);
  const cx = x+w*clamp(.5+config.textX,.25,.75);
  const centerY = y+h*clamp(.5+config.textY,.28,.72);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = '#0a071da0';
  ctx.shadowBlur = small*.016;
  const ty = centerY-(config.title.trim() ? font*.7 : subfont*.6) - (config.note.trim() && config.title.trim() ? subfont*.65 : 0);
  const titleHeight = fitText(config.title,cx,ty,w*.88,font,750,'#fff',2);
  fitText(config.note,cx,ty+titleHeight+(titleHeight ? subfont*.37 : 0),w*.86,subfont,500,'#f2edf9',3);
}

function drawMosaic(page,w,h,small,elapsed,incoming,hitTest) {
  const config = active();
  const gap = (config.mosaicGap ?? 0)*small/720;
  const margin = small*.025;
  const textIndex = {0:0,1:1,2:2,3:2,4:3,5:4}[page.assets.length];
  const rects = mosaicRects(page.assets.length,page.index,h>w);
  const phase = clamp(elapsed/page.length,0,1);
  let imageIndex = 0;
  for (const [i,rect] of rects.entries()) {
    const [rx,ry,rw,rh] = rect;
    const x = margin+rx*(w-2*margin)+gap/2, y = margin+ry*(h-2*margin)+gap/2;
    const width = rw*(w-2*margin)-gap, height = rh*(h-2*margin)-gap;
    const item = i === textIndex ? null : page.assets[imageIndex++];
    const progress = incoming ? clamp((elapsed-i*.055)/Math.min(.48,page.length*.28),0,1) : 1;
    const eased = 1-Math.pow(1-progress,3);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x,y,width,height);
    ctx.clip();
    if (incoming) {
      ctx.globalAlpha = eased;
      if (config.motion !== 'fade') ctx.translate(0,(1-eased)*Math.min(height*.27,small*.08));
    }
    if (item) mosaicImage(item,x,y,width,height,small,phase);
    else mosaicText(config,x,y,width,height,small);
    ctx.restore();
    if (!hitTest) continue;
    if (item) hit.push({id:item.id,x:x+width/2,y:y+height/2,width,height,radians:0});
    else textHit = {x,y,width,height};
  }
}

function fitText(text,x,y,width,size,weight,color,maxLines) {
  if (!text.trim()) return 0;
  ctx.font = weight+' '+size+'px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
  ctx.fillStyle = color;
  const lines = [];
  for (const segment of text.trim().split('\n')) {
    let row = '';
    for (const char of segment) {
      if (row && ctx.measureText(row+char).width > width) { lines.push(row); row = ''; }
      row += char;
    }
    lines.push(row);
  }
  lines.slice(0,maxLines).forEach((line,i) => ctx.fillText(line,x,y+i*size*1.23));
  return Math.min(lines.length,maxLines)*size*1.23;
}

function overlayText(config,w,h,small) {
  const music = chapter === 'music';
  const side = music && w > h;
  const title = small*.078*config.textSize/100;
  const x = w*((side ? .53 : .5)+config.textX);
  const y = h*((side ? .32 : music ? .58 : .755)+config.textY);
  const width = w*(side ? .40 : .86);
  ctx.save();
  ctx.textAlign = side ? 'left' : 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = '#080619c9';
  ctx.shadowBlur = small*.019;
  let height = fitText(config.title,x,y,width,title,750,'#fff',2);
  if (config.artist && music) height += fitText(config.artist,x,y+height+small*.017,width,small*.033,650,'#e8d8ff',2)+small*.017;
  const notes = config.note.split('\n').filter(line => line.trim());
  const index = Math.min(notes.length-1,Math.floor(current/Math.max(total(),1)*notes.length));
  const note = music ? notes[index] ?? '' : config.note;
  if (note) height += fitText(note,x,y+height+small*.025,width,small*.034,500,'#eee9fb',3)+small*.025;
  ctx.restore();
  textHit = {x:side ? x : x-width/2,y,width,height};
}

function draw(now) {
  const w = canvas.width, h = canvas.height, small = Math.min(w,h);
  const config = active();
  hit.length = 0;
  textHit = null;
  background(now,w,h,config);
  if (isMosaic()) {
    const page = currentMosaic(), elapsed = Math.max(0,current-page.offset);
    const transition = (playing || exporting) && page.index > 0 && config.motion !== 'none' && elapsed < Math.min(.48,page.length*.28)+.28;
    if (transition) {
      const prior = mosaicPages()[page.index-1];
      drawMosaic(prior,w,h,small,prior.length,false,false);
    }
    drawMosaic(page,w,h,small,elapsed,transition,true);
    return;
  }
  if (chapter === 'photo') {
    const rectangles = photoRects(config.layout,config.assets.length,w,h);
    config.assets.forEach((item,index) => drawAsset(item,rectangles[index],now,w,h,small));
  } else if (chapter === 'music' && config.assets[0]) {
    const side = w > h;
    const size = Math.min(w*(side ? .33 : .68),h*(side ? .64 : .45));
    drawAsset(config.assets[0],[side ? .29 : .5,side ? .5 : .30,size/w,size/h,-5],now,w,h,small);
  } else if (chapter === 'video') {
    const clip = currentClip();
    if (clip) drawAsset(clip.item,[.5,.39,.77,.61,0],now,w,h,small);
    else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      fitText('导入视频开始拼接',w/2,h*.37,w*.75,small*.06,650,'#f8f2ff',1);
    }
  }
  overlayText(config,w,h,small);
}

function tick(now) {
  requestAnimationFrame(tick);
  if (now-lastFrame < 28) return;
  lastFrame = now;
  const elapsed = previous ? Math.min((now-previous)/1000,.15) : 0;
  previous = now;
  if (exporting) return;
  if (playing) {
    current = Math.min(total(),current+elapsed);
    syncMedia();
    durationLabel();
    if ((chapter === 'video' && currentClip()?.item.id !== visibleClip) ||
        (isMosaic() && currentMosaic().item.id !== visibleClip)) updateClip();
  }
  draw(now);
  if (playing && current >= total()) {
    setPlaying(false);
    if (present && keys.indexOf(chapter) < keys.length-1) showChapter(1);
  }
}

function selectAt(event) {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX-bounds.left)*canvas.width/bounds.width;
  const y = (event.clientY-bounds.top)*canvas.height/bounds.height;
  if (textHit && y >= textHit.y && y <= textHit.y+textHit.height && x >= textHit.x && x <= textHit.x+textHit.width) return 'text';
  const found = [...hit].reverse().find(rect => {
    const dx = x-rect.x, dy = y-rect.y;
    return Math.abs(dx*Math.cos(rect.radians)+dy*Math.sin(rect.radians)) <= rect.width/2 &&
      Math.abs(dy*Math.cos(rect.radians)-dx*Math.sin(rect.radians)) <= rect.height/2;
  });
  return found?.id ?? null;
}

canvas.addEventListener('pointerdown', event => {
  if (present || exporting || event.button !== 0) return;
  setSelected(selectAt(event));
  if (!selection) return;
  const bounds = canvas.getBoundingClientRect();
  const config = active(), item = picked();
  drag = {startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,
    x:item?.x ?? config.textX,y:item?.y ?? config.textY,item,config};
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (!drag) return;
  const x = clamp(drag.x+(event.clientX-drag.startX)/drag.width,-.9,.9);
  const y = clamp(drag.y+(event.clientY-drag.startY)/drag.height,-.9,.9);
  if (drag.item) { drag.item.x = x; drag.item.y = y; }
  else { drag.config.textX = x; drag.config.textY = y; }
  save();
});
canvas.addEventListener('lostpointercapture', () => { drag = null; });

el('chapters').addEventListener('click', event => {
  const button = event.target.closest('[data-chapter]');
  if (button) changeChapter(button.dataset.chapter);
});
el('project').addEventListener('input', event => { project.name = event.target.value; save(); });
el('ratio').addEventListener('change', event => { project.ratio = event.target.value; layoutStudio(); save(); });
el('upload').onclick = el('drop').onclick = () => el('files').click();
el('drop').onkeydown = event => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); el('files').click(); }
};
el('drop').ondragover = event => { event.preventDefault(); el('drop').classList.add('over'); };
el('drop').ondragleave = () => el('drop').classList.remove('over');
el('drop').ondrop = event => {
  event.preventDefault();
  el('drop').classList.remove('over');
  chooseFiles(event.dataTransfer.files);
};
el('files').onchange = event => { if (event.target.files.length) chooseFiles(event.target.files); event.target.value = ''; };
el('audio-file').onchange = event => {
  const blob = event.target.files[0];
  if (!blob) return;
  active().audio = {blob,name:blob.name};
  configureAudio();
  syncMedia(true);
  renderInspector();
  save();
  event.target.value = '';
};
audio.addEventListener('error', () => { if (audio.dataset.url) notify('无法播放此音频文件。'); });
audio.addEventListener('loadedmetadata', () => { syncMedia(true); });
el('assets').addEventListener('click', event => {
  const selectButton = event.target.closest('[data-select]');
  const remove = event.target.closest('[data-remove]');
  if (selectButton) {
    const id = selectButton.dataset.select;
    setSelected(id);
    if (chapter === 'video') seek(reel().find(clip => clip.item.id === id)?.offset ?? current);
    else seekToPhoto(id);
  }
  if (remove) {
    const id = remove.dataset.remove;
    const config = active();
    const item = config.assets.find(asset => asset.id === id);
    config.assets = config.assets.filter(asset => asset.id !== id);
    if (item) release(item);
    if (selection === id) selection = null;
    renderAssets();
    renderInspector();
    updateTimeline();
    seek(current);
    save();
  }
});

function updateField(event) {
  const control = event.target;
  const key = control.dataset.field;
  if (!key) return;
  const config = active(), item = picked();
  const isNumber = control.type === 'number' || control.type === 'range';
  if (control.type === 'number' && event.type !== 'change') return;
  const value = isNumber ? Number(control.value) : control.value;
  if (key === 'time') {
    config.time = clamp(value,2,60);
    control.value = config.time;
    seek(current);
    updateTimeline();
  } else if (key.startsWith('item-') && item) {
    item[key.slice(5)] = value;
  } else if (key.startsWith('clip-') && item?.duration) {
    const minimum = Math.min(.1,item.duration);
    if (key === 'clip-start') item.start = clamp(value,0,item.end-minimum);
    else item.end = clamp(value,item.start+minimum,item.duration);
    control.value = Number(item[key.slice(5)].toFixed(2));
    updateTimeline();
    seek(reel().find(clip => clip.item === item)?.offset ?? 0);
  } else config[key] = value;
  if (key === 'layout') {
    updateHint();
    renderInspector();
    seekToPhoto(selection);
    updateTimeline();
  }
  save();
}

el('inspector').addEventListener('input',updateField);
el('inspector').addEventListener('change',event => { if (event.target.type === 'number') updateField(event); });
el('inspector').addEventListener('click',event => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  const config = active(), item = picked();
  if (action === 'audio') { el('audio-file').click(); return; }
  if (action === 'remove-audio') {
    delete config.audio;
    configureAudio();
  } else if (item) {
    const index = config.assets.indexOf(item);
    if (action === 'reset') Object.assign(item,{x:0,y:0,scale:1,angle:0});
    else {
      const next = clamp(index+(action === 'earlier' ? -1 : 1),0,config.assets.length-1);
      config.assets.splice(index,1);
      config.assets.splice(next,0,item);
    }
    updateTimeline();
    if (chapter === 'video') seek(reel().find(clip => clip.item === item)?.offset ?? 0);
    else seekToPhoto(item.id);
    renderAssets();
  }
  renderInspector();
  save();
});

function togglePlay() {
  if (!playing && current >= total()) seek(0);
  if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  setPlaying(!playing);
}
el('play').onclick = el('show-play').onclick = togglePlay;
el('back').onclick = () => seek(0);
el('forward').onclick = () => { setPlaying(false); seek(total()); };
el('seek').oninput = event => seek(Number(event.target.value));
el('track').addEventListener('click',event => {
  const clip = event.target.closest('[data-goto]');
  if (!clip) return;
  if (chapter === 'video') setSelected(clip.dataset.id);
  seek(Number(clip.dataset.goto));
});
function showChapter(delta) {
  for (let i=keys.indexOf(chapter)+delta;i>=0 && i<keys.length;i+=delta) {
    const key = keys[i];
    if (key === 'video' && !project.chapters.video.assets.some(item => item.duration)) continue;
    changeChapter(key,true);
    return;
  }
}
el('presentation').onclick = () => {
  present = true;
  document.body.classList.add('showing');
  el('show-tools').hidden = false;
  changeChapter('photo',true);
  el('show-close').focus();
};
function closeShow() {
  setPlaying(false);
  present = false;
  document.body.classList.remove('showing');
  el('show-tools').hidden = true;
  el('presentation').focus();
}
el('show-close').onclick = closeShow;
el('show-prev').onclick = () => showChapter(-1);
el('show-next').onclick = () => showChapter(1);
addEventListener('keydown', event => { if (present && event.key === 'Escape') closeShow(); });

function download(blob,extension) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const name = project.name.trim().replace(/[\\/:*?"<>|]/g,'-') || 'Yearframe';
  link.href = url;
  link.download = name + ' - ' + sections[chapter].title + '.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),30000);
}
el('export').onclick = () => el('export-dialog').showModal();
el('png').onclick = () => {
  el('export-dialog').close();
  const selected = selection;
  selection = null;
  draw(performance.now());
  selection = selected;
  canvas.toBlob(blob => { if (blob) download(blob,'png'); });
};

el('movie').onclick = async () => {
  el('export-dialog').close();
  if (!total()) { notify('请先导入可播放的视频。'); return; }
  if (!window.MediaRecorder || !canvas.captureStream) { notify('当前浏览器无法录制画布视频。'); return; }
  let stream, recorder, statusTimer, audioTrack;
  const savedTime = current;
  try {
    setPlaying(false);
    exporting = true;
    document.body.classList.add('recording');
    seek(0);
    draw(performance.now());
    stream = canvas.captureStream(0);
    let videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack?.requestFrame) {
      videoTrack?.stop();
      stream = canvas.captureStream(30);
      videoTrack = stream.getVideoTracks()[0];
    }
    if (chapter === 'video' || (chapter === 'music' && audio.dataset.url)) {
      if (chapter === 'video') reel().forEach(clip => wireAudio(loadItem(clip.item).node));
      else wireAudio(audio);
      await audioContext.resume();
      audioTrack = audioOutput.stream.getAudioTracks()[0];
      stream.addTrack(audioTrack);
    }
    const formats = ['video/mp4;codecs=avc1.420034,mp4a.40.2','video/webm;codecs=vp8,opus','video/webm','video/mp4'];
    const mimeType = formats.find(format => MediaRecorder.isTypeSupported(format));
    recorder = new MediaRecorder(stream,mimeType ? {mimeType,videoBitsPerSecond:6500000} : {});
    const chunks = [];
    const complete = new Promise((resolve,reject) => {
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = event => reject(event.error);
      recorder.onstop = resolve;
    });
    const length = total();
    const startedAt = performance.now();
    let lastSecond = -1;
    recorder.start(250);
    draw(startedAt);
    videoTrack?.requestFrame?.();
    setPlaying(true);
    statusTimer = setInterval(() => {
      const now = performance.now();
      current = Math.min(length,(now-startedAt)/1000);
      syncMedia();
      draw(now);
      videoTrack?.requestFrame?.();
      if (Math.floor(current) !== lastSecond) {
        lastSecond = Math.floor(current);
        notify('正在录制 ' + displayTime(current) + ' / ' + displayTime(length) + '，请保持页面开启',true);
      }
      if (current >= length) {
        clearInterval(statusTimer);
        setPlaying(false);
        setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); },80);
      }
    },1000/30);
    await complete;
    const type = recorder.mimeType || mimeType || 'video/webm';
    const blob = new Blob(chunks,{type});
    if (!blob.size) throw new Error('empty recording');
    download(blob,type.includes('mp4') ? 'mp4' : 'webm');
    notify('视频已生成。');
  } catch (error) {
    console.warn(error);
    notify('视频录制失败，请重试。');
  } finally {
    clearInterval(statusTimer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    if (audioTrack && stream) stream.removeTrack(audioTrack);
    if (stream) stream.getTracks().forEach(track => track.stop());
    exporting = false;
    document.body.classList.remove('recording');
    setPlaying(false);
    seek(savedTime);
  }
};

(async function start() {
  try {
    const saved = await openDraft();
    if (saved?.chapters && ratios[saved.ratio]) project = saved;
    el('save-status').textContent = saved ? '已保存在本机' : '仅储存在本机';
  } catch { el('save-status').textContent = '仅本次编辑'; }
  el('project').value = project.name;
  keys.forEach(key => project.chapters[key].assets.forEach(loadItem));
  configureAudio();
  layoutStudio();
  requestAnimationFrame(tick);
})();
