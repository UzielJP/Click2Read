// Fider launch film. Time in seconds, geometry in 1080-high stage units.
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');

process.chdir(__dirname);
const [locale='es', layout='feed', mode] = process.argv.slice(2);
const en = locale === 'en', wide = layout === 'wide';
const W = wide ? 1920 : 864, H = 1080, X = W/2;
const scale = wide ? 1 : 1.25;
const canvas = createCanvas(W*scale,H*scale), g=canvas.getContext('2d');
const out = '../../dist/film/';
fs.mkdirSync(out,{recursive:true});
const file=out+'Fider-'+locale+'-'+layout;
const ink='#073e40',mint='#99e0c8',paper='#fff9ed',dark='#063437';
const T=(es,eng)=>en?eng:es;
const clamp=x=>Math.min(1,Math.max(0,x));
const ease=x=>{x=clamp(x);return x*x*x*(10+x*(-15+6*x))};
const E=(t,start,d=.6)=>ease((t-start)/d);
const images={};
function layer(x,y,s,angle,opacity,draw){
  if(opacity<=0||s<=0)return;
  g.save();g.translate(x,y);g.scale(s,s);g.rotate(angle);
  g.globalAlpha*=clamp(opacity);draw();g.restore();
}
function pathBox(x,y,w,h,r){
  g.beginPath();g.roundRect(x,y,w,h,r);
}
function box(x,y,w,h,r,fill){
  pathBox(x,y,w,h,r);g.fillStyle=fill;g.fill();
}
function ramp(x,y,x1,y1,colors){
  const grad=g.createLinearGradient(x,y,x1,y1);
  colors.forEach((c,i)=>grad.addColorStop(i/(colors.length-1),c));return grad;
}
function label(str,x,y,size,color=ink,align='center',max=W-80,weight=700){
  g.font=weight+' '+size+'px "Segoe UI"';
  g.letterSpacing=(-size*.042)+'px';g.textAlign=align;g.fillStyle=color;
  g.fillText(str,x,y,max);
}
function shadow(w,h,r){
  // Soft contact shadow, cached at quarter resolution.
  const key='shadow'+w;
  if(!images[key]){
    const a=createCanvas((w+420)/4,(h+420)/4),q=a.getContext('2d');
    q.shadowColor='#00262455';q.shadowBlur=17;q.shadowOffsetY=12;
    q.fillStyle='#003536';q.beginPath();q.roundRect(52,52,w/4,h/4,r/4);q.fill();images[key]=a;
  }
  g.drawImage(images[key],-w/2-210,-h/2-210,w+420,h+420);
}
function logo(x,y,w,opacity=1){
  layer(x,y,w/512,0,opacity,()=>g.drawImage(images.icon,-256,-256,512,512));
}
function phone(key,x,y,w,angle=0,opacity=1,change=0,typed=0){
  layer(x,y,w/360,angle,opacity,()=>{
    shadow(380,780,49);
    const metal=ramp(-190,-390,190,390,['#fbffff','#7a918e','#eef9f5','#657876','#e2ede9','#48625f']);
    for(const [sx,sy,h] of [[-193,-205,82],[188,-167,63],[188,-81,35]])box(sx,sy,5,h,2,metal);
    box(-191,-391,382,782,47,metal);
    box(-189,-389,378,778,46,'#182324');
    box(-187,-387,374,774,44,'#050b0c');
    pathBox(-180,-380,360,760,38);g.clip();
    g.drawImage(images[key],-180,-380,360,760);
    if(change)layer(0,0,1,0,change,()=>g.drawImage(images.edit,-180,-380,360,760));
    if(typed)layer(0,0,1,0,typed,()=>g.drawImage(images.typed,-180,-380,360,760));

  });
}
function pc(x,y,w){
  layer(x,y,w/1366,0,1,()=>{
    shadow(1400,894,36);
    box(-701,-447,1402,894,34,'#8e9e9b');
    box(-699,-445,1398,890,33,'#101516');
    pathBox(-683,-430,1366,860,17);g.save();g.clip();g.drawImage(images.pc,-683,-430,1366,860);g.restore();
    box(-767,445,1534,28,13,ramp(0,445,0,475,['#f2f4ef','#acb8b5','#4a5554']));
    box(-106,445,212,10,5,'#788783');
  });
}
function fileCard(name,x,y,a,s,color){
  layer(x,y,s,a,1,()=>{
    shadow(152,192,18);
    box(-76,-96,152,192,18,'#fffefb');
    box(-54,-70,65,7,3,color);box(-54,-50,103,6,3,'#dee6df');
    box(-54,-32,85,6,3,'#dee6df');label(name,0,60,36,color,'center',129);
  });
}
function intro(t){
  const gather=E(t,.48,.98),lift=E(t,1.24,.6);
  const names=['PDF','XLS','JS','JPG','DOC','MD','PPT','ZIP'];
  names.forEach((s,i)=>{
    const a=(i+.5)*Math.PI/4+t*.18,r=(1-gather)*(1.17-.15*E(t,0,.8));
    fileCard(s,X+Math.cos(a)*r*(wide?612:340),510+Math.sin(a)*r*375,
      Math.sin(a)*.27+(1-gather)*.13,1-gather*.92,['#ba463f','#068570','#29488c','#ae663b'][i%4]);
  });
  logo(X,510-64*lift,222+22*E(t,0,.95)+18*Math.sin(gather*Math.PI),1);
  layer(X,705+50*(1-lift),1,0,lift,()=>label('Fider',0,0,127));
}
function title(lines,x,y,t,size,color,max,align){
  lines.forEach((txt,i)=>{
    let k=E(t,.09*i,.54);
    layer(x,y+size*1.04*i+43*(1-k),1,0,k,()=>label(txt,0,0,size,color,align,max));
  });
}
function hero(t){
  let k=E(t,0,.88);
  const x=wide?180:X;
  title([T('Tus archivos.','Your files.'),T('Una sola app.','One app.')],x,wide?466:140,t,wide?120:88,ink,wide?910:780,wide?'left':'center');
  phone('home',wide?1390:X,(wide?582:1028)+380*(1-k)-12*t,(wide?415:590)+t*11,.09*(1-k)-.025*t,k);
}
function filters(t){
  const k=E(t,0,.56);
  title(wide?[T('Buscá por','Search by'),T('formato.','format.')]:[T('Elegí el formato.','Pick a format.')],
    wide?150:X,wide?460:152,t,wide?114:83,paper,wide?820:800,wide?'left':'center');
  const w=(wide?774:684)+15*t;
  layer(wide?1400:X,(wide?524:633)+150*(1-k),w/360,0,k,()=>{
    shadow(360,380,23);
    pathBox(-180,-190,360,380,23);g.clip();
    g.drawImage(images.filter,0,760,720,760,-180,-190,360,380);
  });
}
function reading(t){
  const index=t<1.95?0:t<3.58?1:2;
  const u=t-[0,1.95,3.58][index];
  const name=['pdf','photo','md'][index];
  const text=[T('Un atlas.','An atlas.'),T('Una foto.','A photo.'),T('Tus notas.','Your notes.')][index];
  const caption=['PDF','JPG','Markdown'][index];
  const y=wide?550:660;
  const x=wide?1320:X;
  phone(name,x,y-6*u,(wide?424:346)+u*7,.014*(u-.75));
  if(wide){
    label(caption,205,457,54,'#247d70','left');
    label(text,200,595,118,ink,'left',815);
  }else{
    label(caption,X,101,39,'#247d70');
    label(text,X,197,84);
  }
}
function edit(t){
  const k=E(t,0,.5);
  const x=wide?1350:X;
  const w=(wide?640:669)+26*t;
  title([T('Un cambio','One quick'),T('en el código.','code edit.')],wide?155:X,wide?454:137,t,wide?107:81,ink,wide?800:790,wide?'left':'center');
  phone('code',x,(wide?878:1177)+190*(1-k)-9*t,w,-.045+.014*t,k,E(t,.75,.27),E(t,1.78,.13));
}
function devices(t){
  const k=E(t,0,.85),p=E(t,.2,.8);
  const width=wide?1130:689;
  title(['Android + Windows'],X,wide?163:198,t,wide?94:74,ink,W-100,'center');
  pc(X+(wide?66:24)+105*(1-k),wide?614:576,width*(.94+.06*k+.01*t));
  phone('home',X-(wide?544:251)-138*(1-p),(wide?677:757)+170*(1-p)-5*t,wide?293:210,-.055*(1-p),p);
}
function facts(t){
  const x=wide?X-596:79;
  const lines=[['30',T('visores.','viewers.')],['139',T('extensiones.','extensions.')]];
  lines.forEach(([number,word],i)=>{
    const k=E(t,i*.42,.55);
    layer(x,(wide?451:448)+i*167+65*(1-k),1,0,k,()=>{
      const size=wide?135:89;
      label(number,0,0,size,mint,'left');
      const start=g.measureText(number).width+size*.19;
      label(word,start,0,size,paper,'left',W-x-start-50);
    });
  });
  const a=E(t,1.25,.54);
  layer(x,wide?760:766,1,0,a,()=>label(T('Sin conexión. Sin telemetría.','Offline. No telemetry.'),0,0,wide?64:49,mint,'left',W-x*2,500));
}
function end(t){
  const k=E(t,0,.84),u=E(t,.38,.62),v=E(t,.75,.68);
  logo(X,365,248*(.78+.22*k),k);
  layer(X,655+45*(1-u),1,0,u,()=>{
    label('Fider',0,0,151);
    label('Files and Reader',0,72,52,ink,'center',690,400);
  });
  layer(X,902,1,0,v,()=>{
    label('github.com/UzielJP/Click2Read',0,0,wide?43:39,ink,'center',765,600);
    label('Uziel Juarez Piñeiro',0,60,34,'#38736b','center',720,400);
  });
}
const scenes=[[0,intro],[2.65,hero],[5.65,filters],[8.23,reading],[13.85,edit],[17.42,devices],[21.05,facts],[24.68,end]];
function frame(time){
  g.setTransform(scale,0,0,scale,0,0);
  const [start,scene]=scenes.findLast(([s])=>s<=time);
  const night=scene===facts||scene===filters;
  const colors=night?[ink,dark,'#032727']:scene===edit?['#ebfbf4','#c4ecde','#95d9c4']:[paper,'#fffdf7','#ecf4ec'];
  g.fillStyle=ramp(0,0,W,H,colors);g.fillRect(0,0,W,H);
  scene(time-start);
  // A mint sheet crosses the frame on the opening and closing downbeats.
  for(const cut of [2.65,24.68]){
    if(Math.abs(time-cut)<.36){
      const p=E(time,cut-.36,.72);
      layer(X,(2*p-.5)*H,1,0,1,()=>box(-X,-H*.54,W,H*1.08,0,mint));
    }
  }
}
async function main(){
  for(const name of ['pc','home','filter','pdf','photo','md','code','edit','typed','icon']){
    const source=name==='icon'?'../../assets/fider/app/fider-app-512.png':'shots/'+locale+name+'.png';
    images[name]=await loadImage(source);
  }
  if(mode==='preview'){
    const w=wide?464:278,h=w*H/W,board=createCanvas(w*4,Math.ceil(h*3)),q=board.getContext('2d');
    [0,2,4.4,7.35,9.2,11.3,12.8,15.95,19.8,23.7,26,29].forEach((t,i)=>{
      frame(t);q.drawImage(canvas,i%4*w,Math.floor(i/4)*h,w,h);
    });
    fs.writeFileSync(file+'-board.jpg',board.toBuffer('image/jpeg',92));return;
  }
  frame(4.45);
  if(wide){logo(238,250,112);label('Fider',323,277,85,ink,'left');}
  else {box(0,0,W,H,0,paper);logo(X-89,139,95);label('Fider',X-20,165,77,ink,'left');label(T('Tus archivos.','Your files.'),X,340,108);label(T('Una sola app.','One app.'),X,455,108);phone('home',X,1225,601,-.066);}
  fs.writeFileSync(file+'.jpg',canvas.toBuffer('image/jpeg',96));
  const ff=spawn(process.env.FFMPEG||'ffmpeg',['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',canvas.width+'x'+canvas.height,'-r','30','-i','-','-i','soundtrack.m4a','-c:v','libx264','-threads','5','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart','-t','30',file+'.mp4'],{stdio:['pipe','inherit','inherit']});
  const done=once(ff,'close');
  for(let i=0;i<900;i++){
    frame(i/30);
    if(!ff.stdin.write(Buffer.from(canvas.data())))await once(ff.stdin,'drain');
  }
  ff.stdin.end();
  if((await done)[0]!==0)throw Error('Encoding failed');
}
main().catch(err=>{console.error(err);process.exitCode=1});
