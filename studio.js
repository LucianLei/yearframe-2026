'use strict';

const el = id => document.getElementById(id);
const canvas = el('frame');
const ctx = canvas.getContext('2d');
const aurora = document.createElement('canvas');
let glow;
try { glow = renderer(aurora); } catch (error) { console.warn(error.message); }

const sections = {
  photo: { title:'年度照片', icon:'▧', hint:'单张与故事', import:'导入照片', accept:'image/*' },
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
  motion:'drift', textX:0, textY:0, textSize:100, assets:[], ...options
});
const example = (id,name,src,title='',story='') => ({id,name,src,kind:'image',x:0,y:0,scale:1,angle:0,title,story});
let project = {
  name:'我的 2026 年度回顾', ratio:'wide',
  chapters:{
    photo:starter({photoSeconds:5,assets:[
      example('coast','示例 · 原野','coast.jpg','路还在向前','把这一张留到最后挑。比起抵达，我更记得出发时公路两边的风。'),
      example('dawn','示例 · 夜色','dawn.jpg','夜色慢下来','想留下这条街，是因为那天难得没有赶路。'),
      example('city','示例 · 城市','city.jpg','抬头的那一刻','从熟悉的街口经过，这次刚好遇见了楼缝里的光。'),
      example('lake','示例 · 湖面','lake.jpg','水面很安静','这一张让我想起，那天在湖边什么也没做。'),
      example('field','示例 · 清晨','field.jpg','一天的开头','太阳出来之前，山野还是雾蒙蒙的。我等到了第一束光。'),
      example('mountain','示例 · 山谷','mountain.jpg','留一点空白','走了很久才到这里。最想记住的是坐下以后吹来的风。')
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
const picked = () => chapter === 'photo' ? currentPhoto()?.item : active().assets.find(item => item.id === selection);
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
  if (chapter === 'photo') return active().assets.length * photoSeconds();
  if (chapter === 'music') return Number(active().time);
  return reel().reduce((seconds,clip) => seconds + clip.length,0);
}

const photoSeconds = () => project.chapters.photo.photoSeconds ?? 5;

function photoReel() {
  const length = photoSeconds();
  return project.chapters.photo.assets.map((item,index) => ({item,index,length,offset:index*length}));
}

function currentPhoto() {
  const photos = project.chapters.photo.assets;
  const length = photoSeconds();
  const index = Math.min(photos.length-1,Math.floor(current/length));
  return photos[index] && {item:photos[index],index,length,offset:index*length};
}

const pendingMetadata = new Set();
function hydratePhotoMetadata(item) {
  if (!item.blob || item.metadataRead || pendingMetadata.has(item.id)) return;
  pendingMetadata.add(item.id);
  readPhotoMetadata(item.blob).then(metadata => {
    if (!project.chapters.photo.assets.includes(item)) return;
    item.metadataRead = true;
    item.capture = {...metadata,...item.capture};
    if (chapter === 'photo' && picked() === item) {
      for (const [key,value] of Object.entries(item.capture)) {
        const control = el('inspector').querySelector('[data-field="capture-' + key + '"]');
        if (control && control !== document.activeElement) control.value = value;
      }
      const status = el('metadata-status');
      if (status) status.textContent = metadataStatus(item);
    }
    save();
  }).catch(() => {
    if (!project.chapters.photo.assets.includes(item)) return;
    item.metadataRead = true;
    if (chapter === 'photo' && picked() === item && el('metadata-status')) {
      el('metadata-status').textContent = metadataStatus(item);
    }
    save();
  }).finally(() => pendingMetadata.delete(item.id));
}

function metadataStatus(item) {
  if (!item.blob) return '示例照片，可手动填写。';
  if (!item.metadataRead) return '正在读取照片自带的拍摄信息…';
  return Object.values(item.capture ?? {}).some(Boolean) ? '可修改或补充拍摄信息。' : '未找到可读取的拍摄信息，可手动填写。';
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
    chapter === 'photo' ? active().assets.length + ' 张照片 · ' + limit + ' 秒' : limit + ' 秒';
  el('play').disabled = !limit;
  el('seek').disabled = !limit;
  const items = chapter === 'video' ? reel() : chapter === 'photo' ? photoReel() : [{item:{id:'scene',name:sections[chapter].title},length:limit,offset:0}];
  el('track').innerHTML = items.map(clip =>
    '<button class="clip" style="flex:' + (clip.length || 1) + '" data-goto="' + clip.offset + '" data-id="' + escape(clip.item.id) + '" title="' + escape(clip.item.name) + '">' +
    escape(clip.item.name) + ' · ' + Number(clip.length.toFixed(1)) + 's</button>'
  ).join('');
  updateClip();
}

function updateClip() {
  visibleClip = chapter === 'video' ? currentClip()?.item.id : chapter === 'photo' ? currentPhoto()?.item.id : 'scene';
  for (const clip of el('track').children) clip.classList.toggle('current',clip.dataset.id === visibleClip);
}

function renderAssets() {
  const info = sections[chapter];
  el('drop').querySelector('span').textContent = info.import;
  el('files').accept = info.accept;
  el('files').multiple = chapter !== 'music';
  const activeId = chapter === 'photo' ? currentPhoto()?.item.id : selection;
  el('assets').innerHTML = active().assets.map(item => {
    const thumb = item.kind === 'image' ? '<img class="thumb" alt="" src="' + escape(loadItem(item).source) + '">' : '<span class="thumb" aria-hidden="true">▷</span>';
    return '<li class="asset' + (activeId === item.id ? ' active' : '') + '"><button class="asset-select" data-select="' + escape(item.id) +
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

function backdropInspector(config) {
  const source = config.colorSource ?? 'media';
  return section('Afterglow 背景',
    select('取色方式','colorSource',source,{media:'跟随画面色彩',manual:'固定色调'}) +
    select(source === 'media' ? '无素材时的色调' : '色调','palette',config.palette,
      {violet:'紫罗兰',mint:'青绿色',amber:'琥珀色'}) +
    select('光环场景','scene',config.scene,sceneNames) +
    '<div class="fields">' + field('亮度','light','range',config.light,'min="0" max="100"') +
    field('速度','speed','range',config.speed,'min="0" max="180"') + '</div>') +
    section('背景大字',
      select('显示背景大字','backdropType',config.backdropType ?? 'on',{on:'显示',off:'隐藏'}) +
      field('章节大字','backdropTitle','text',config.backdropTitle ?? sections[chapter].title,'maxlength="14"'));
}

function renderInspector() {
  const config = active();
  const item = picked();
  if (chapter === 'photo') {
    renderPhotoInspector(config,item);
    return;
  }
  const fields = field(chapter === 'music' ? '歌曲 / 专辑' : '标题','title','text',config.title,'maxlength="100"') +
    (chapter === 'music' ? field('歌手 / 推荐语','artist','text',config.artist,'maxlength="100"') : '') +
    field(chapter === 'music' ? '歌词 / 文案，每行一句' : '说明文字','note','textarea',config.note);
  const clipFields = item && chapter === 'video' && item.duration ?
    '<div class="fields">' + field('起点（秒）','clip-start','number',Number(item.start.toFixed(2)),'min="0" step=".1"') +
    field('终点（秒）','clip-end','number',Number(item.end.toFixed(2)),'min=".1" step=".1"') + '</div>' : '';
  const itemFields = item ? section(escape(item.name),
    '<div class="fields">' + field('缩放','item-scale','range',item.scale,'min=".3" max="3" step=".01"') +
    field('旋转','item-angle','range',item.angle,'min="-35" max="35" step="1"') + '</div>' + clipFields +
    '<div class="row-actions"><button class="button" data-action="earlier">前移</button><button class="button" data-action="later">后移</button><button class="button" data-action="reset">复位</button></div>') : '';
  const audioFields = chapter === 'music' ? section('音频',
    '<div class="row-actions"><button class="button" data-action="audio">' + (config.audio ? '更换音频' : '添加音频') +
    '</button>' + (config.audio ? '<button class="button" data-action="remove-audio">移除</button>' : '') + '</div>' +
    (config.audio ? '<p>' + escape(config.audio.name) + '</p>' : '')) : '';
  el('mode-label').textContent = item ? '素材图层' : selection === 'text' ? '文字图层' : '画面';
  el('inspector').innerHTML = section('文字',fields + field('文字大小','textSize','range',config.textSize,'min="55" max="150"')) +
    itemFields + section('构图与动画',select('前景动效','motion',config.motion,{drift:'轻微漂浮',zoom:'慢推近',fade:'淡入',none:'静止'}) +
      (chapter === 'video' ? '' : field('时长（秒）','time','number',config.time,'min="2" max="60" step="1"'))) +
    backdropInspector(config) + audioFields;
}

function renderPhotoInspector(config,item) {
  el('mode-label').textContent = selection === 'text' ? '文字卡' : item ? '单张照片' : '画面';
  const metadata = item?.capture ?? {};
  const details = item ? section('拍摄信息',[
    field('拍摄设备','capture-device','text',metadata.device,'maxlength="90"'),
    field('镜头','capture-lens','text',metadata.lens,'maxlength="90"'),
    field('拍摄参数','capture-settings','text',metadata.settings,'maxlength="130"'),
    field('拍摄时间','capture-date','text',metadata.date,'maxlength="60"'),
    '<p id="metadata-status">' + metadataStatus(item) + '</p>'
  ].join('')) + section('故事背景',
    field('照片标题','item-title','text',item.title,'maxlength="40"') +
    field('为什么选择这张照片？','item-story','textarea',item.story)
  ) + section('位置与顺序',
    field('照片缩放','item-scale','range',item.scale,'min=".7" max="1.35" step=".01"') +
    '<div class="row-actions"><button class="button" data-action="earlier">前移</button><button class="button" data-action="later">后移</button>' +
    '<button class="button" data-action="reset">位置复位</button></div>'
  ) : section('照片', '<p>导入照片后，可为每一张补充拍摄信息和故事。</p>');
  el('inspector').innerHTML = details + section('放映',
    field('每张停留（秒）','photoSeconds','number',photoSeconds(),'min="2" max="20" step="1"') +
    select('切换效果','motion',config.motion,{drift:'柔和淡入',zoom:'轻微推近',fade:'淡入',none:'直接切换'})
  ) + backdropInspector(config);
  const story = el('inspector').querySelector('[data-field="item-story"]');
  if (story) story.maxLength = 200;
}

function layoutStudio() {
  el('chapters').innerHTML = keys.map(key => {
    const info = sections[key];
    return '<button class="chapter" data-chapter="' + key + '" aria-current="' + (chapter === key) +
      '"><span class="symbol" aria-hidden="true">' + info.icon + '</span><span><b>' + info.title + '</b><small>' + info.hint + '</small></span></button>';
  }).join('');
  el('work-title').textContent = sections[chapter].title;
  updateHint();
  const ratio = chapter === 'photo' ? 'portrait' : project.ratio;
  el('ratio-control').hidden = chapter === 'photo';
  el('photo-ratio').hidden = chapter !== 'photo';
  el('stage').dataset.chapter = chapter;
  [canvas.width,canvas.height] = ratios[ratio];
  el('ratio').value = project.ratio;
  el('stage').dataset.ratio = ratio;
  aurora.width = Math.round(canvas.width/2);
  aurora.height = Math.round(canvas.height/2);
  renderAssets();
  renderInspector();
  updateTimeline();
}

function updateHint() {
  el('move-hint').textContent = chapter === 'photo' ? '拖动照片或文字卡，微调各自的位置' : '点击画面选择图层，拖动调整位置';
}

function seekToPhoto(id) {
  if (chapter !== 'photo') return;
  const index = active().assets.findIndex(item => item.id === id);
  if (index >= 0 && index !== currentPhoto()?.index) {
    setPlaying(false);
    seek(index*photoSeconds());
  }
}

function refreshPhotoSelection(previousId) {
  if (chapter !== 'photo' || previousId === currentPhoto()?.item.id) return;
  selection = null;
  renderAssets();
  renderInspector();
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
  const previousId = chapter === 'photo' ? currentPhoto()?.item.id : null;
  current = clamp(target,0,total());
  refreshPhotoSelection(previousId);
  durationLabel();
  updateClip();
  syncMedia(true);
}

function chooseFiles(list) {
  const accepts = sections[chapter].accept.split('/')[0] + '/';
  const accepted = Array.from(list).filter(file => file.type.startsWith(accepts) ||
    (chapter === 'photo' && !file.type && /\.(jpe?g|png|gif|webp|avif|heic|heif|tiff?|bmp)$/i.test(file.name)));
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
  if (chapter === 'photo') newItems.forEach(hydratePhotoMetadata);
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

function backdropItem() {
  if (chapter === 'photo') return currentPhoto()?.item;
  if (chapter === 'video') return currentClip()?.item;
  return active().assets[0];
}

function colorString(rgb,alpha = 1) {
  const [r,g,b] = rgb.map(Math.round);
  return 'rgba('+r+','+g+','+b+','+alpha+')';
}

function background(now,w,h,config) {
  const item = config.colorSource !== 'manual' ? backdropItem() : null;
  const target = (item && sampleBackdrop(loadItem(item).node)) || palettes[config.palette] || palettes.violet;
  const colors = backdropColors(target,now,chapter);
  const base = colors.slice(9,12).map(channel => 8+channel*.26);
  const depth = colors.slice(6,9).map(channel => 6+channel*.055);
  ctx.fillStyle = colorString(base);
  ctx.fillRect(0,0,w,h);
  const life = exporting || present ? current : now/1000;
  const fraction = ((life * config.speed / 100 / 9) % 1 + 1) % 1;
  ctx.save();
  ctx.globalAlpha = config.light/100;
  if (glow) {
    try {
      glow.render(fraction,colors.map(channel => channel/255),[.72,.8,.24],Number(config.scene));
      ctx.drawImage(aurora,0,0,w,h);
    } catch { glow = null; }
  }
  if (!glow) {
    const gradient = ctx.createRadialGradient(w*.5,h*.5,0,w*.5,h*.5,Math.hypot(w,h)*.54);
    const stops = [0,.29,.36,.41,.54,.62,.69,.84,.94,1];
    stops.forEach((stop,i) => gradient.addColorStop(clamp(stop+(i && i < 9 ? Math.sin(fraction*2*Math.PI)*.017 : 0),0,1),
      i%3 === 2 ? colorString(colors.slice(3,6),.66) : colorString(base,.4)));
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,w,h);
  }
  ctx.restore();
  const shade = ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,colorString(depth,0));
  shade.addColorStop(1,colorString(depth,.68));
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,w,h);
  return colors;
}

let backdropTitleMask;

function drawBackdropTitle(title,w,y,size,colors) {
  const font = '800 '+size+'px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
  const key = JSON.stringify([title,w,font]);
  if (backdropTitleMask?.key !== key) {
    const glyph = document.createElement('canvas');
    glyph.width = w;
    glyph.height = Math.ceil(size*1.5);
    const glyphContext = glyph.getContext('2d');
    glyphContext.font = font;
    glyphContext.textAlign = 'center';
    glyphContext.textBaseline = 'middle';
    glyphContext.fillText(title,w/2,glyph.height/2,w*.95);

    const mask = document.createElement('canvas');
    mask.width = glyph.width;
    mask.height = glyph.height;
    const edge = mask.getContext('2d');
    const radius = Math.max(.75,size*.006);
    for (let direction = 0; direction < 8; direction++) {
      const angle = direction*Math.PI/4;
      edge.drawImage(glyph,radius*Math.cos(angle),radius*Math.sin(angle));
    }
    // Subtract the filled glyph from the expanded silhouette, including overlapping strokes.
    edge.globalCompositeOperation = 'destination-out';
    edge.drawImage(glyph,0,0);
    edge.globalCompositeOperation = 'destination-in';
    edge.fillStyle = 'rgba(0,0,0,.39)';
    edge.fillRect(0,0,mask.width,mask.height);
    edge.globalCompositeOperation = 'destination-over';
    edge.globalAlpha = .12;
    edge.drawImage(glyph,0,0);

    const ink = document.createElement('canvas');
    ink.width = mask.width;
    ink.height = mask.height;
    backdropTitleMask = {key,mask,ink,color:null};
  }
  const layer = backdropTitleMask;
  const color = colorString(colors);
  if (color !== layer.color) {
    const inkContext = layer.ink.getContext('2d');
    inkContext.globalCompositeOperation = 'copy';
    inkContext.drawImage(layer.mask,0,0);
    inkContext.globalCompositeOperation = 'source-in';
    inkContext.fillStyle = color;
    inkContext.fillRect(0,0,layer.ink.width,layer.ink.height);
    layer.color = color;
  }
  ctx.drawImage(layer.ink,0,y-layer.ink.height/2);
}

function drawBackdropType(w,h,colors,config) {
  if (config.backdropType === 'off') return;
  const year = project.name.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? '2026';
  const title = String(config.backdropTitle ?? sections[chapter].title).trim();
  const portrait = h > w;
  const small = Math.min(w,h);
  const light = colors.slice(0,3);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = '700 '+(portrait ? w*.44 : small*.52)+'px "PingFang SC","Helvetica Neue",system-ui,sans-serif';
  ctx.fillStyle = colorString(light,.19);
  ctx.strokeStyle = colorString(light,.62);
  ctx.lineWidth = small*.0022;
  ctx.textAlign = 'left';
  ctx.fillText(year.slice(0,2),w*.035,h*(portrait ? .103 : .145),w*.62);
  ctx.strokeText(year.slice(0,2),w*.035,h*(portrait ? .103 : .145),w*.62);
  ctx.textAlign = 'right';
  ctx.fillText(year.slice(2),w*.965,h*(portrait ? .60 : .61),w*.62);
  ctx.strokeText(year.slice(2),w*.965,h*(portrait ? .60 : .61),w*.62);
  ctx.restore();
  if (title) drawBackdropTitle(title,w,h*(portrait ? .9 : .79),portrait ? w*.224 : small*.24,light);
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

function drawAsset(item,rect,colors,w,h,small) {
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
  ctx.fillStyle = colorString(colors.slice(9,12).map(channel => 10+channel*.19));
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip();
  drawCover(node,-width/2,-height/2,width,height,chapter === 'video' ? 'contain' : 'cover');
  ctx.restore();
  ctx.lineWidth = Math.max(2,small*(selection === item.id && !present && !exporting ? .006 : .0025));
  ctx.strokeStyle = selection === item.id && !present && !exporting ? colorString(colors.slice(0,3),.92) : '#ffffff7a';
  ctx.stroke();
  ctx.restore();
  hit.push({id:item.id,x,y,width,height,radians});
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

function glassCard(x,y,w,h) {
  const radius = 36;
  ctx.save();
  rounded(x,y,w,h,radius);
  ctx.shadowColor = '#080713bc';
  ctx.shadowOffsetY = 14;
  ctx.shadowBlur = 38;
  const glass = ctx.createLinearGradient(x,y,x+w,y+h);
  glass.addColorStop(0,'#e9ecff27');
  glass.addColorStop(.4,'#6f77ab34');
  glass.addColorStop(1,'#a9a3df23');
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip();
  const highlight = ctx.createRadialGradient(x+w*.13,y-22,10,x+w*.13,y-22,w*.69);
  highlight.addColorStop(0,'#edf0ff4a');
  highlight.addColorStop(.36,'#bdd6ff19');
  highlight.addColorStop(1,'#bdd6ff00');
  ctx.fillStyle = highlight;
  ctx.fillRect(x,y,w,h);
  ctx.restore();
  const rim = ctx.createLinearGradient(x,y,x+w,y+h);
  rim.addColorStop(0,'#ffffffbb');
  rim.addColorStop(.35,'#c6c8ee36');
  rim.addColorStop(.66,'#bcbae422');
  rim.addColorStop(1,'#ebdfff88');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}

function photoFrame(item) {
  const node = loadItem(item).node;
  const showYear = active().backdropType !== 'off';
  const sourceWidth = node.naturalWidth || 4;
  const sourceHeight = node.naturalHeight || 3;
  const fit = Math.min(622/sourceWidth,(showYear ? 520 : 635)/sourceHeight);
  return {node,width:sourceWidth*fit,height:sourceHeight*fit,centerY:showYear ? .363 : .303};
}

function photoCardTop(item) {
  const {height,centerY} = photoFrame(item);
  return Math.max(570,1280*centerY+40+height/2);
}

function photoCardHeight(item) {
  const lines = Object.values(item.capture ?? {}).filter(Boolean).length;
  const title = item.title?.trim() ?? '';
  const story = item.story?.trim() ?? '';
  const storyLines = story.split('\n').reduce((sum,line) => sum+Math.max(1,Math.ceil(line.length/23)),0);
  return clamp(55+(lines ? 42+lines*34 : 0)+(lines && (title || story) ? 22 : 0)+
    (title || story ? 40 : 0)+(title ? (title.length > 15 ? 95 : 54) : 0)+(story ? storyLines*33+10 : 0),
  140,475);
}

function photoCard(item,w,h,editable) {
  const width = 622, height = photoCardHeight(item);
  const x = 49+w*(item.cardX ?? 0), y = Math.min(photoCardTop(item)+h*(item.cardY ?? 0),h-height-10);
  glassCard(x,y,width,height);
  if (editable) textHit = {x,y,width,height};
  const capture = item.capture ?? {};
  const lines = [capture.device,capture.lens,capture.settings,capture.date].filter(Boolean);
  const story = item.story?.trim() ?? '';
  const title = item.title?.trim() ?? '';
  const hasStory = Boolean(title || story);
  const contentX = x+36, contentW = width-72;
  let contentY = y+30;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.shadowColor = '#080713c7';
  ctx.shadowBlur = 8;
  if (lines.length) {
    contentY += fitText('拍摄信息',contentX,contentY,contentW,19,700,'#e4dfff',1)+11;
    for (const [index,line] of lines.entries()) {
      contentY += fitText(line,contentX,contentY,contentW,index === 0 && capture.device ? 27 : 20,
        index === 0 && capture.device ? 700 : 500,'#f5f3ff',1)+6;
    }
  }
  if (lines.length && hasStory) {
    ctx.fillStyle = '#ded8ff45';
    ctx.fillRect(contentX,contentY+7,contentW,1);
    contentY += 22;
  }
  if (hasStory) {
    contentY += fitText('故事背景',contentX,contentY,contentW,19,700,'#e4dfff',1)+11;
    if (title) contentY += fitText(title,contentX,contentY,contentW,35,750,'#fff',2)+11;
    if (story) {
      const available = Math.max(49,y+height-25-contentY);
      const size = clamp(Math.sqrt(available*contentW/Math.max(story.length,1)*.70),16,27);
      fitText(story,contentX,contentY,contentW,size,500,'#f7f5ff',Math.max(1,Math.floor(available/(size*1.23))));
    }
  }
  ctx.restore();
}

function drawPhoto(w,h,small) {
  const slide = currentPhoto();
  if (!slide) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitText('导入照片开始放映',w/2,h*.46,w*.85,small*.06,700,'#fff',1);
    ctx.restore();
    return;
  }
  const {item,offset,length,index} = slide;
  const config = active();
  const frame = photoFrame(item);
  const progress = clamp((current-offset)/length,0,1);
  const editable = !present && !exporting;
  const scale = clamp(item.scale ?? 1,.7,1.35)*(config.motion === 'zoom' ? 1+progress*.042 : 1);
  const width = frame.width*scale, height = frame.height*scale;
  const x = w*(.5+(item.x ?? 0)), y = h*(frame.centerY+(item.y ?? 0));
  const opacity = (playing || exporting) && index > 0 && config.motion !== 'none' ?
    .22+.78*clamp((current-offset)/(config.motion === 'fade' ? .24 : .42),0,1) : 1;
  ctx.save();
  ctx.globalAlpha = opacity;
  rounded(x-width/2,y-height/2,width,height,29);
  ctx.shadowColor = '#080714bb';
  ctx.shadowBlur = 35;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#28243d';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.clip();
  drawCover(frame.node,x-width/2,y-height/2,width,height);
  ctx.restore();
  ctx.strokeStyle = '#e9e0ff73';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (editable) hit.push({id:item.id,x,y,width,height,radians:0});
  if (item.title || item.story || Object.values(item.capture ?? {}).some(Boolean) || editable) photoCard(item,w,h,editable);
  ctx.restore();
}

function draw(now) {
  const w = canvas.width, h = canvas.height, small = Math.min(w,h);
  const config = active();
  hit.length = 0;
  textHit = null;
  const colors = background(now,w,h,config);
  drawBackdropType(w,h,colors,config);
  if (chapter === 'photo') {
    drawPhoto(w,h,small);
    return;
  }
  if (chapter === 'music' && config.assets[0]) {
    const side = w > h;
    const size = Math.min(w*(side ? .33 : .68),h*(side ? .64 : .45));
    drawAsset(config.assets[0],[side ? .29 : .5,side ? .5 : .30,size/w,size/h,-5],colors,w,h,small);
  } else if (chapter === 'video') {
    const clip = currentClip();
    if (clip) drawAsset(clip.item,[.5,.39,.77,.61,0],colors,w,h,small);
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
    const before = chapter === 'photo' ? currentPhoto()?.item.id : null;
    current = Math.min(total(),current+elapsed);
    if (!present) refreshPhotoSelection(before);
    syncMedia();
    durationLabel();
    if ((chapter === 'video' && currentClip()?.item.id !== visibleClip) ||
        (chapter === 'photo' && currentPhoto()?.item.id !== visibleClip)) updateClip();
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
  const layer = selectAt(event);
  if (!layer) return;
  setPlaying(false);
  setSelected(layer);
  const bounds = canvas.getBoundingClientRect();
  const config = active(), item = picked();
  const photo = chapter === 'photo';
  const target = photo ? item : item ?? config;
  const xKey = layer === 'text' ? (photo ? 'cardX' : 'textX') : 'x';
  const yKey = layer === 'text' ? (photo ? 'cardY' : 'textY') : 'y';
  drag = {
    startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,
    x:target[xKey] ?? 0,y:target[yKey] ?? 0,target,xKey,yKey,
    limitX:photo ? (layer === 'text' ? .085 : .32) : .9,
    limitY:photo ? (layer === 'text' ? .27 : .32) : .9
  };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (!drag) return;
  const x = clamp(drag.x+(event.clientX-drag.startX)/drag.width,-drag.limitX,drag.limitX);
  const maxY = drag.yKey === 'cardY' ? (1280-photoCardHeight(drag.target)-10-photoCardTop(drag.target))/1280 : drag.limitY;
  const y = clamp(drag.y+(event.clientY-drag.startY)/drag.height,-drag.limitY,maxY);
  drag.target[drag.xKey] = x;
  drag.target[drag.yKey] = y;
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
    if (chapter === 'photo') setPlaying(false);
    renderAssets();
    renderInspector();
    updateTimeline();
    seek(current);
    if (chapter === 'photo') { renderAssets(); renderInspector(); }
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
  if (key === 'photoSeconds') {
    const index = currentPhoto()?.index ?? 0;
    config.photoSeconds = clamp(value,2,20);
    control.value = config.photoSeconds;
    seek(index*photoSeconds());
    updateTimeline();
    renderAssets();
  } else if (key.startsWith('capture-') && item) {
    item.capture ??= {};
    item.capture[key.slice(8)] = value;
  } else if (key === 'time') {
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
  if (key === 'colorSource') {
    const paletteLabel = el('inspector').querySelector('[data-field="palette"]').parentElement.firstChild;
    paletteLabel.textContent = value === 'media' ? '无素材时的色调' : '色调';
  }
  save();
}

el('inspector').addEventListener('focusin',event => {
  if (chapter === 'photo' && event.target.matches('input,textarea,select')) setPlaying(false);
});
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
    if (action === 'reset') Object.assign(item,{x:0,y:0,scale:1,angle:0,...(chapter === 'photo' ? {cardX:0,cardY:0} : {})});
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
  if (chapter === 'photo') setPlaying(false);
  seek(Number(clip.dataset.goto));
});
function showChapter(delta) {
  for (let i=keys.indexOf(chapter)+delta;i>=0 && i<keys.length;i+=delta) {
    const key = keys[i];
    if (key === 'video' && !project.chapters.video.assets.some(item => item.duration)) continue;
    if (key === 'photo' && !project.chapters.photo.assets.length) continue;
    changeChapter(key,true);
    return;
  }
}
el('presentation').onclick = () => {
  present = true;
  document.body.classList.add('showing');
  el('show-tools').hidden = false;
  if (project.chapters.photo.assets.length) changeChapter('photo',true);
  else showChapter(1);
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
  if (!total()) { notify(chapter === 'photo' ? '请先导入照片。' : '请先导入可播放的视频。'); return; }
  if (!window.MediaRecorder || !canvas.captureStream) { notify('当前浏览器无法录制画布视频。'); return; }
  let stream, recorder, statusTimer, audioTrack;
  const savedTime = current;
  try {
    setPlaying(false);
    exporting = true;
    document.body.classList.add('recording');
    seek(0);
    backdropBlend = null;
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
    if (saved?.chapters && ratios[saved.ratio]) {
      project = saved;
      const photo = project.chapters.photo;
      if (!photo.photoSeconds) {
        const first = photo.assets[0];
        if (first) {
          first.title ??= photo.title;
          first.story ??= photo.note;
          for (const item of photo.assets) Object.assign(item,{x:0,y:0,scale:1,angle:0});
        }
        photo.photoSeconds = 5;
        save();
      }
    }
    el('save-status').textContent = saved ? '已保存在本机' : '仅储存在本机';
  } catch { el('save-status').textContent = '仅本次编辑'; }
  el('project').value = project.name;
  keys.forEach(key => project.chapters[key].assets.forEach(loadItem));
  project.chapters.photo.assets.forEach(hydratePhotoMetadata);
  configureAudio();
  layoutStudio();
  requestAnimationFrame(tick);
})();
