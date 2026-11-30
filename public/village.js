// A seeded night landscape stays in place when the entrance resizes.
export function drawVillage(canvas) {
  const paint = () => {
    const {width:w,height:h} = canvas.getBoundingClientRect();
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
    const c = canvas.getContext('2d');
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
  const observer=new ResizeObserver(paint);observer.observe(canvas);paint();
}
