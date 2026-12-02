// Seeded village landscapes stay in place across resizes and reflect the current time of day.
export function drawVillage(canvas) {
  const paint = () => {
    const {width:w,height:h} = canvas.getBoundingClientRect();
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
    const c = canvas.getContext('2d');
    if (!c) return;
    c.scale(scale,scale);
    let seed=511;
    const rand=() => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const sky=c.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,'#10292e'); sky.addColorStop(.55,'#355c59'); sky.addColorStop(1,'#d7aa78');
    c.fillStyle=sky; c.fillRect(0,0,w,h);
    for (let i=0; i<100; i++) {
      const x=rand()*w, y=rand()*h*.64, s=rand()*1.4+.35;
      c.fillStyle='rgba(249,232,188,'+(.2+rand()*.55)+')';
      c.fillRect(x,y,s,s);
    }
    const x=w*.77,y=h*.23,r=Math.min(w*.082,h*.094);
    c.fillStyle='#f0d6a1'; c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
    c.save(); c.clip(); c.fillStyle='rgba(147,128,93,.11)';
    for (let i=0;i<120;i++) { c.beginPath(); c.arc(x+(rand()-.5)*r*2,y+(rand()-.5)*r*2,r*rand()*.14,0,Math.PI*2); c.fill(); }
    c.restore();
    function hill(level,amp,color,frequency) {
      const offset=rand()*6;
      const ridge = u => h*(level + amp*(Math.sin(u*frequency+offset)*.6 + Math.sin(u*frequency*2.3+.8)*.26 + Math.cos(u*frequency*5.7)*.14));
      c.fillStyle=color;c.beginPath();c.moveTo(0,h);
      for(let px=0;px<=w+4;px+=4)c.lineTo(px,ridge(px/w));
      c.lineTo(w,h);c.closePath();c.fill();
      return ridge;
    }
    hill(.57,.11,'#557472',6);hill(.64,.097,'#3b605f',7.4);
    function pine(px,py,size,color) {
      c.fillStyle=color;c.beginPath();c.moveTo(px,py-size);
      for(let j=1;j<=4;j++){const yy=py-size+j*size*.22;c.lineTo(px+size*.056*j,yy);if(j<4)c.lineTo(px+size*.026*j,yy-size*.035);}
      c.lineTo(px+size*.025,py-size*.10);c.lineTo(px+size*.025,py);c.lineTo(px-size*.025,py);
      for(let j=4;j>=1;j--){const yy=py-size+j*size*.22;c.lineTo(px-size*.056*j,yy);if(j>1)c.lineTo(px-size*.026*(j-1),yy-size*.24);}
      c.closePath();c.fill();
    }
    const middle=hill(.76,.068,'#274a48',5.5);
    for(let i=0;i<150;i++){const px=rand()*w;pine(px,middle(px/w)+1,h*(.015+rand()*.045),'#274a48');}
    const floor=hill(.87,.047,'#183837',8);
    for(let i=0;i<8;i++){
      const u=.23+i*.071+(rand()-.5)*.03,px=w*u,py=floor(u)-2,s=Math.min(w,h)*(.033+rand()*.018);
      c.fillStyle='#1a3735';c.fillRect(px-s*.48,py-s*.55,s,s*.66);
      c.beginPath();c.moveTo(px-s*.65,py-s*.51);c.lineTo(px,py-s*1.02);c.lineTo(px+s*.65,py-s*.51);c.closePath();c.fill();
      c.fillStyle='#eec18a';c.fillRect(px-s*.29,py-s*.4,s*.14,s*.17);c.fillRect(px+s*.17,py-s*.4,s*.16,s*.17);
    }
    for(let i=0;i<36;i++){const u=rand();if(u>.18 && u<.84)continue;pine(u*w,floor(u)+5,h*(.09+rand()*.16),'#173733');}
    hill(.965,.037,'#112d2d',6);
    for(let i=0;i<w*h/38;i++){c.fillStyle=rand()>.5?'rgba(255,242,218,.038)':'rgba(0,15,20,.05)';c.fillRect(rand()*w,rand()*h,1,1);}
  };
  if ('ResizeObserver' in window) {
    const observer=new ResizeObserver(paint);observer.observe(canvas);
  } else {
    addEventListener('resize', paint);
  }
  paint();
}

const STAGE_PALETTES = {
  day: ['#688a82','#d0cfa3','#efdbac','#869d8b','#5a8073','#385f54','#26483e','#183a32'],
  evening: ['#8e787b','#e1b18b','#ffdd9e','#a78a78','#846f65','#635e51','#484c41','#303c33'],
  night: ['#172b3e','#597075','#eddcaa','#536774','#3c5563','#304a51','#213d43','#142d33'],
  lobby: ['#1c363c','#7d8f86','#f1dfb0','#4f6866','#375451','#274542','#1c3735','#132928'],
};

export function sceneMood(phase) {
  if (phase === 'vote' || phase === 'defense') return 'evening';
  if (phase === 'night' || phase === 'opening' || phase === 'judgment') return 'night';
  if (phase === 'lobby') return 'lobby';
  return 'day';
}

// Draw the village hero banner matching the mockup's layered pine hills and cottages.
export function paintHeroScene(canvas, mood = 'day') {
  const box = canvas.getBoundingClientRect();
  const w = Math.round(box.width), h = Math.round(box.height);
  if (!w || !h) return;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const paletteKey = Object.hasOwn(STAGE_PALETTES, mood) ? mood : 'day';
  const key = [w, h, scale, paletteKey].join('/');
  if (canvas.dataset.paint === key) return;
  const c = canvas.getContext('2d');
  if (!c) return;
  canvas.dataset.paint = key;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  c.scale(scale, scale);

  let seed = 421;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const [top, horizon, light, far, mid, near, village, front] = STAGE_PALETTES[paletteKey];

  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, top);
  sky.addColorStop(0.84, horizon);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  if (paletteKey === 'night' || paletteKey === 'lobby') {
    const stars = paletteKey === 'night' ? 90 : 45;
    for (let i = 0; i < stars; i++) {
      c.fillStyle = 'rgba(252,241,210,' + (0.25 + rand() * 0.5) + ')';
      c.fillRect(rand() * w, rand() * h * 0.64, 1.3, 1.3);
    }
  }

  const sx = w * 0.77, sy = h * 0.31, r = Math.min(w * 0.055, h * 0.13);
  const halo = c.createRadialGradient(sx, sy, r * 0.7, sx, sy, r * 3.8);
  halo.addColorStop(0, 'rgba(255,235,175,.24)');
  halo.addColorStop(1, 'rgba(255,235,175,0)');
  c.fillStyle = halo;
  c.fillRect(0, 0, w, h);
  c.fillStyle = light;
  c.beginPath();
  c.arc(sx, sy, r, 0, Math.PI * 2);
  c.fill();

  function ridge(base, variation, freq, color, offset) {
    const y = x => h * (base + variation * (0.58 * Math.sin(x / w * freq + offset) + 0.32 * Math.sin(x / w * freq * 2.35 + offset) + 0.15 * Math.cos(x / w * freq * 5.1)));
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x < w + 4; x += 3) c.lineTo(x, y(x));
    c.lineTo(w, h);
    c.closePath();
    c.fill();
    return y;
  }

  function pine(x, y, s, color) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y - s);
    for (let i = 1; i <= 4; i++) {
      const yy = y - s + i * s * 0.215;
      c.lineTo(x + s * 0.062 * i, yy);
      if (i < 4) c.lineTo(x + s * 0.032 * i, yy - s * 0.055);
    }
    c.lineTo(x + s * 0.018, y);
    c.lineTo(x - s * 0.018, y);
    for (let i = 4; i >= 1; i--) {
      const yy = y - s + i * s * 0.215;
      c.lineTo(x - s * 0.062 * i, yy);
      if (i > 1) c.lineTo(x - s * 0.032 * (i - 1), yy - s * 0.24);
    }
    c.closePath();
    c.fill();
  }

  ridge(0.55, 0.12, 8, far, 1.5);
  const wood = ridge(0.66, 0.1, 7.6, mid, 2);
  for (let i = 0; i < w / 4; i++) {
    const x = rand() * w;
    pine(x, wood(x) + 1, h * (0.014 + rand() * 0.045), mid);
  }
  const hill = ridge(0.79, 0.07, 6.4, near, 1.3);
  for (let i = 0; i < w / 9; i++) {
    const x = rand() * w;
    pine(x, hill(x) + 1, h * (0.025 + rand() * 0.07), near);
  }
  const ground = ridge(0.89, 0.055, 7.4, village, 3.3);
  for (let i = 0; i < 9; i++) {
    const x = w * (0.45 + i * 0.049 + (rand() - 0.5) * 0.014);
    const y = ground(x);
    const s = Math.min(h * 0.16, w * 0.035) * (0.64 + rand() * 0.45);
    c.fillStyle = village;
    c.fillRect(x - s * 0.48, y - s * 0.52, s, s * 0.6);
    c.beginPath();
    c.moveTo(x - s * 0.64, y - s * 0.5);
    c.lineTo(x, y - s * 1.07);
    c.lineTo(x + s * 0.63, y - s * 0.5);
    c.closePath();
    c.fill();
    c.fillStyle = light;
    c.fillRect(x - s * 0.27, y - s * 0.37, s * 0.13, s * 0.16);
    c.fillRect(x + s * 0.16, y - s * 0.37, s * 0.13, s * 0.16);
  }
  const floor = ridge(0.97, 0.045, 5, front, 2);
  for (let i = 0; i < 15; i++) {
    const x = w * (0.88 + rand() * 0.14);
    pine(x, floor(x) + 1, h * (0.10 + rand() * 0.23), front);
  }
  for (let i = 0; i < w * h / 42; i++) {
    c.fillStyle = rand() > 0.5 ? 'rgba(255,250,210,.041)' : 'rgba(12,26,22,.045)';
    c.fillRect(rand() * w, rand() * h, 1, 1);
  }
}
