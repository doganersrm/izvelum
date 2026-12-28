// Izvelum.html wave(): 14 geçmiş günün arasındaki iplikler hareket eder.
// Ön eğri ve mercan işaretçi seçili günün ölçümlerine sabitlenir.
import { P, c, mobile, isDark, pi, TAU, lerp, clamp, mix, line, M, rect, circle, glow, halo, measure,
  trafficLevel, signalAt, smooth, clock, volume, MB, lerpSeries, gauss, pill } from './core.ts';
import type { Look } from '../Stage.tsx';
import type { WavePick } from './wave.ts';

export type HistoryInput = {
  x: number; y: number; w: number; h: number; grow: number;
  rows: (number | null)[][]; id: number; k: number; hasLarge: boolean;
};
export function lerpHistory(a: HistoryInput, b: HistoryInput, t: number): HistoryInput {
  return { ...b, grow: lerp(a.grow, b.grow, t), rows: b.rows.map((row,i)=>lerpSeries(a.rows[i] ?? row,row,t)) };
}
const N=192;
type HistoryModel = ReturnType<typeof buildHistory>;
export function buildHistory(input: HistoryInput) {
 const {x,y,w,h,k,hasLarge,grow}=input, t=(k+.5)/96, tx=x+t*w;
 const send=input.rows[14]!, levels=send.map(trafficLevel), peak=Math.max(...levels);
 const intensity=levels[k]! * grow;
 const data=input.rows.map(row=>row.map(v=>(v ?? 0)/MB)), hi=Math.max(1,...data.slice(0,14).flat());
 const bands=mobile?39:52, back=y+h*.65, front=y+h*.92, baseline=front+7;
 const rows=data.map((row,j)=>Array.from({length:N+1},(_,q)=>smooth(row,q/N,1.6)))
 let crest=0; const strips=[]
 const volMax=Math.max(1,...rows[14]!)

 const value=(q:number)=>.69*Math.pow(rows[14]![q]!/volMax,.68)

 for(let n=0;n<=bands;n++){
  const z=n/bands,v=z*13,lo=Math.floor(v),up=Math.min(13,lo+1),blend=v-lo
  const today=n===bands
  const path=new Float32Array((N+1)*6)
  for(let q=0;q<=N;q++){
   const u=q/N
   let a=lerp(rows[lo]![q]!,rows[up]![q]!,blend)
   const drift=.062*Math.cos(11*u+3*z)*Math.sin(pi*u)
   let xx=x+w*(u+drift*(1-z))
   let amp=.41*Math.pow(Math.max(0,a/hi),.78)
   if(!today){
    amp*=.93+.30*Math.sin(z*6.2+u*4.1);amp+=.030*Math.sin(pi*u)**2*Math.sin(24*u+9*z)
   }
   const ridge=gauss(u,t-.019*(1-z),.045+.06*(1-z))
   if(z>.66&&hasLarge)amp=lerp(amp,value(q),ridge*((z-.66)/.34)**2.25)
   if(today)amp=value(q)
   const yy=lerp(back,front,z)-h*amp*grow
   if(today&&Math.abs(t-u)<.0001)crest=yy
   // Gerçek gün eğrileri ve seçili ölçüm sabittir. Hareket aradaki ipliklere verilir.
   const gate=Math.sin(pi*u)**.74*Math.sqrt(levels[Math.min(95,Math.floor(u*96))]!*intensity)
   const lift=today||n%(bands/13)===0?0:h*.075*gate*(1-.84*gauss(u,t,.042))*(.76+.24*Math.cos(z*3))
   const phi=TAU*(u*1.84-z*.72),psi=TAU*(u*3.25+z*.51)
   path[q*6]=xx;path[q*6+1]=yy
   path[q*6+2]=lift*Math.sin(phi);path[q*6+3]=lift*Math.cos(phi)
   path[q*6+4]=lift*.45*Math.sin(psi);path[q*6+5]=lift*.45*Math.cos(psi)
  }
  const gradient=c.createLinearGradient(x,0,x+w,0)
  const base=mix(P.waveA,P.waveB,.03+Math.sin(z*2.8)*.74)
  const warm= z>.67
  const col=warm?mix(P.waveC,P.waveD,(z-.67)/.33):base
  const edge=warm?P.waveEdge:base
  let stops: [number,string][]=[[0,P.edgeA],[.115,P.edgeB],[.87,P.edgeC],[1,P.edgeD]]
  stops.push([.25,base],[.45,base],[.74,base])
  if(warm){
   stops=stops.filter(([u])=>Math.abs(u-t)>.17)
   stops.push([t-.17,base],[t-.09,edge],[t-.046,col],[t,col],[t+.046,col],[t+.1,edge],[t+.17,base])
  }
  stops.filter(([p])=>p>=0&&p<=1).sort((a,b)=>a[0]-b[0]).forEach(([p,col])=>gradient.addColorStop(p,col))
  strips.push({path,gradient,base,today,z,warm})
 }

 return { ...input, levels, intensity, peak, baseline, strips, tx, t, crest, send, bands };
}
export function paintHistoryStatic(m: HistoryModel) {
 const {x,y,w,h,baseline,tx,intensity,peak,bands,strips}=m;
 c.save();
 for(let i=0;i<=24;i++){
  let xx=x+w*i/24
  if(i%4===0)line(xx,y+h*.07,xx,baseline,P.grid,.8,[2,6])
  if(i!==24)for(let a=0;a<4;a++)line(xx+a*w/96,baseline+4,xx+a*w/96,baseline+(a===0?10:7),P.ticks,.8)
 }
 line(x+w,baseline+4,x+w,baseline+10,P.ticks,.8)
 const bottom=y+h+20
 for(let i=0;i<=24;i+=mobile?6:4)M(String(i).padStart(2,'0')+':00',x+w*i/24,bottom,P.axis,mobile?10:11.5,i===0?'left':i===24?'right':'center')
 glow(tx,y+h*.55,h*.62,P.warm,.13*intensity);glow(x+w*.36,y+h*.60,h*.69,P.aura,.15*peak)
 // Biriken yarı saydam sırtları bir kez boyayarak tekrar kullan.
 for(let j=0;j<bands;j++){
  const {path,gradient,z}=strips[j]!
  c.beginPath();c.moveTo(path[0]!,path[1]!)
  for(let i=6;i<path.length;i+=6)c.lineTo(path[i]!,path[i+1]!)
  c.strokeStyle=gradient;c.lineWidth=1.02;c.globalAlpha=(j%(bands/13)===0)?.72:.32
  c.stroke();c.lineTo(x+w,baseline);c.lineTo(x,baseline);c.closePath()
  c.globalAlpha=1;c.fillStyle=P.shadow;c.fill()
 }

 c.restore();
}
export function pickHistory(m: HistoryModel, px: number, py: number): WavePick | null {
 if(px<m.x||px>m.x+m.w||py<m.y-12||py>m.baseline+26)return null;
 const k=clamp(Math.floor((px-m.x)*96/m.w),0,95);
 const front=m.strips[m.bands]!.path;
 const near=Math.abs(py-front[(2*k+1)*6+1]!)<(mobile?18:12);
 return {id: near ? m.id : null, k};
}
export function paintHistoryFrame(m: HistoryModel, sec: number, look: Look<WavePick,undefined>) {
 const {x,w,baseline,tx,t,crest,levels,intensity,strips,bands,send,k}=m;
 const label=clock(k)+'  /  '+volume(send[k]);
  const phase=TAU*sec/6,s1=Math.sin(phase),c1=Math.cos(phase),s2=Math.sin(phase*2),c2=Math.cos(phase*2)
  c.save();c.lineJoin='round'
  for(let j=0;j<strips.length;j++){
   const {path,gradient,today,z,warm}=strips[j]!
   if(!today&&j%(bands/13)===0)continue
   c.beginPath();c.moveTo(path[0]!,path[1]!)
   for(let i=6;i<path.length;i+=6){
    let yy=path[i+1]!+path[i+2]!*c1-path[i+3]!*s1+path[i+4]!*c2-path[i+5]!*s2
    c.lineTo(path[i]!,yy)
   }
   c.globalAlpha=1;c.strokeStyle=gradient;c.lineWidth=today?2.15:1.07
   const sheen=.5+.5*Math.cos(phase*2-TAU*z)
   c.globalAlpha=today?1:.33+z*.16+.24*sheen*intensity
   c.stroke()
   if(!today&&j!==bands-6&&j!==bands-17)continue
   c.lineTo(x+w,baseline);c.lineTo(x,baseline);c.closePath()
   c.globalAlpha=1
   c.fillStyle=today?P.front:P.depth
   c.fill()
  }
  // Hareketli ışık sabit kalan ön eğriyi izler.
  const frontPath=strips[strips.length-1]!.path
  const trace=(u:number,scale:number)=>{
   const energy=Math.sqrt(signalAt(levels,u)*intensity)
   if(energy<=0)return
   const j=Math.floor(u*N),k=6*Math.min(j,N-1),frac=u*N-Math.min(j,N-1)
   const xx=lerp(frontPath[k]!,frontPath[k+6]!,frac),yy=lerp(frontPath[k+1]!,frontPath[k+7]!,frac)
   const col=(Math.abs(u-t)<.105)?P.beam:P.trace
   const fade=clamp(Math.min(u,1-u)*14,0,1)*scale*energy
   c.save();c.globalCompositeOperation=isDark()?'lighter':'source-over'
   let g=c.createLinearGradient(xx-.125*w,0,xx,0)
   g.addColorStop(0,col+'00');g.addColorStop(.76,col+'62');g.addColorStop(1,isDark()?P.point:col)
   c.beginPath()
   for(let n=Math.max(0,j-Math.ceil(.125*N));n<=j;n++)c.lineTo(frontPath[n*6]!,frontPath[n*6+1]!)
   c.lineTo(xx,yy);c.strokeStyle=g;c.lineWidth=2.2;c.globalAlpha=fade;c.stroke()
   glow(xx,yy,mobile?7:13,col,.57*fade);circle(xx,yy,mobile?2.1:2.55,P.point,isDark()?null:col,1.3);c.restore()
  }
  trace((sec/6+.41)%1,1);trace((sec/6+.72)%1,.88)
  c.restore()
 if(m.grow>.6){
  c.save(); c.globalAlpha=clamp((m.grow-.6)/.4,0,1);
  line(tx,crest,tx,baseline+6,P.eventBar,1,[3,4])
  halo(tx,crest,mobile?13:16,sec/2,P.warm,intensity);glow(tx,crest,26,P.warm,(.43+.16*Math.sin(pi*sec))*intensity);circle(tx,crest,8,'#ff845a35','#ff9773a1',1)
  circle(tx,crest,4.2,P.orange,P.dotLine,1.6)
  let width=measure(label,mobile?10.8:12.2,'m')+26,px=clamp(tx-width/2,x,x+w-width),py=crest-(mobile?39:44)
  rect(px,py,width,27,P.caption,8);M(label,px+width/2,py+18,P.captionText,mobile?10.8:12.2,'center'); c.restore()
 }

 if(look.hover && !mobile && look.hover.k!==k){
   const slot=look.hover.k, px=x+w*(slot+.5)/96;
   line(px,m.y,px,baseline,P.axis,.8,[1,3]);
   pill(clock(slot)+'  /  '+volume(send[slot]),px,baseline-28,x,x+w);
 }
}
