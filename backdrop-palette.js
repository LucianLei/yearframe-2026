'use strict';

function hslFromRgb(red,green,blue) {
  const [r,g,b] = [red,green,blue].map(value => value/255);
  const high = Math.max(r,g,b), low = Math.min(r,g,b), span = high-low;
  const light = (high+low)/2;
  if (!span) return [0,0,light];
  const hue = high === r ? ((g-b)/span+6)%6 : high === g ? (b-r)/span+2 : (r-g)/span+4;
  return [hue*60,span/(1-Math.abs(2*light-1)),light];
}

function rgbFromHsl(hue,saturation,light) {
  const amplitude = saturation*Math.min(light,1-light);
  return [0,8,4].map(offset => {
    const phase = (offset+hue/30)%12;
    return 255*(light-amplitude*Math.max(-1,Math.min(phase-3,9-phase,1)));
  });
}

function paletteFromPixels(pixels) {
  const bins = Array.from({length:18},(_,index) => ({index,weight:0,saturation:0,hueX:0,hueY:0}));
  let visible = 0, chromatic = 0, neutralLight = 0;
  for (let i=0;i<pixels.length;i+=4) {
    const alpha = pixels[i+3]/255;
    if (alpha < .35) continue;
    const [h,s,l] = hslFromRgb(pixels[i],pixels[i+1],pixels[i+2]);
    visible += alpha;
    neutralLight += l*alpha;
    if (s < .12 || l < .075 || l > .975) continue;
    const bin = bins[Math.round(h/20)%bins.length];
    const w = alpha*(.34+s*.85)*(.7+.3*Math.sin(Math.PI*l));
    const radians = h*Math.PI/180;
    bin.hueX += Math.cos(radians)*w;
    bin.hueY += Math.sin(radians)*w;
    bin.saturation += s*w;
    bin.weight += w;
    chromatic += alpha;
  }
  if (!visible) return null;
  if (chromatic/visible < .055) {
    const highlight = 174+neutralLight/visible*65;
    return [highlight,highlight,highlight,151,151,151,96,96,96,58,58,58];
  }
  bins.sort((a,b) => b.weight-a.weight);
  const main = bins[0];
  const accent = bins.find(bin => {
    const distance = Math.abs(bin.index-main.index);
    return Math.min(distance,18-distance) >= 3 && bin.weight >= main.weight*.24;
  }) || main;
  const tone = (bin,light,scale) => {
    const hue = (Math.atan2(bin.hueY,bin.hueX)*180/Math.PI+360)%360;
    const saturation = Math.min(.88,Math.max(.34,bin.saturation/bin.weight*scale));
    return rgbFromHsl(hue,saturation,light);
  };
  return [...tone(main,.87,.87),...tone(main,.60,1.18),...tone(accent,.46,1.10),...tone(main,.32,1.04)];
}

const paletteSampler = document.createElement('canvas');
paletteSampler.width = paletteSampler.height = 38;
const palettePixels = paletteSampler.getContext('2d',{willReadFrequently:true});
const sampledPalettes = new WeakMap();

function sampleBackdrop(node) {
  const isVideo = typeof node.videoWidth === 'number';
  if (isVideo ? node.readyState < 2 || node.seeking : !node.complete || !node.naturalWidth) return sampledPalettes.get(node)?.colors;
  const cached = sampledPalettes.get(node);
  const time = isVideo ? node.currentTime : 0;
  const delta = Math.abs(time-(cached?.time ?? 0));
  if (cached && (!isVideo || delta < (node.paused ? .045 : .32))) return cached.colors;
  let colors;
  try {
    palettePixels.clearRect(0,0,38,38);
    palettePixels.drawImage(node,0,0,38,38);
    colors = paletteFromPixels(palettePixels.getImageData(0,0,38,38).data);
  } catch {
    colors = null;
  }
  sampledPalettes.set(node,{time,colors});
  return colors;
}

let backdropBlend;
function backdropColors(target,now,chapterKey) {
  if (!backdropBlend || backdropBlend.chapter !== chapterKey) {
    backdropBlend = {chapter:chapterKey,color:target.slice(),at:now};
    return backdropBlend.color;
  }
  const elapsed = Math.max(0,Math.min(100,now-backdropBlend.at));
  const fraction = 1-Math.exp(-elapsed/165);
  backdropBlend.color = backdropBlend.color.map((channel,index) => channel+(target[index]-channel)*fraction);
  backdropBlend.at = now;
  return backdropBlend.color;
}
