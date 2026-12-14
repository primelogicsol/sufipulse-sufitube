'use client';
import {useEffect,useRef,useState} from 'react';
import {Download} from 'lucide-react';
import styles from './PoetLiterary.module.css';

export type LiteraryCardMode='english'|'urdu'|'romanUrdu';
export type LiteraryCardData={poetName:string;poetSubtitle:string;title:string;english:string;urdu:string;romanUrdu:string;commentary:string;published:boolean};
const W=1080, PAD=68, BLUE='#071B3E', IVORY='#FFF8E9', GOLD='#E7C46D';
const serif='Georgia, "Times New Roman", serif';
const urduFont='"GKSLRI Share Urdu"';
let fontPromise:Promise<void>|undefined;
function loadUrduFont(){
 if(!fontPromise)fontPromise=(async()=>{const f=new FontFace('GKSLRI Share Urdu','url(/fonts/NotoNastaliqUrdu-Regular.ttf)');await f.load();document.fonts.add(f);await document.fonts.ready;})();
 return fontPromise;
}
type Line={text:string;baseline:number;font:string;fill:string;align:CanvasTextAlign;direction:CanvasDirection};
async function renderCard(canvas:HTMLCanvasElement,data:LiteraryCardData,mode:LiteraryCardMode){
 if(mode==='urdu')await loadUrduFont();else await document.fonts.ready;
 const m=canvas.getContext('2d');if(!m)throw Error('Card renderer unavailable.');
 const lines:Line[]=[],rules:number[]=[];
 let y=PAD;
 function block(text:string,font:string,fill:string,align:CanvasTextAlign,dir:CanvasDirection,step:number,space:number){
  m!.font=font;m!.direction=dir;
  for(const paragraph of text.replace(/\r\n/g,'\n').split('\n')){
   if(!paragraph.trim()){y+=step*.4;continue;}
   let line='';
   for(const word of paragraph.trim().split(/\s+/)){
    const candidate=line?line+' '+word:word;
    if(m!.measureText(candidate).width<=W-2*PAD){line=candidate;continue;}
    if(line){lines.push({text:line,baseline:y+step*.72,font,fill,align,direction:dir});y+=step;line='';}
    if(m!.measureText(word).width>W-2*PAD){
      for(const char of Array.from(word)){if(line&&m!.measureText(line+char).width>W-2*PAD){lines.push({text:line,baseline:y+step*.72,font,fill,align,direction:dir});y+=step;line='';}line+=char;}
    }else line=word;
   }
   if(line){lines.push({text:line,baseline:y+step*.72,font,fill,align,direction:dir});y+=step;}
  }
  y+=space;
 }
 function rule(){rules.push(y+6);y+=32;}
 block('SufiPulse','bold 66px '+serif,IVORY,'center','ltr',82,0);
 block('Global Kashmiri Sufi Literary Recovery Initiative','italic 30px '+serif,IVORY,'center','ltr',42,18);
 rule();
 block(data.poetName,'bold 53px '+serif,IVORY,'center','ltr',66,0);
 if(data.poetSubtitle)block(data.poetSubtitle.toUpperCase(),'bold 25px '+serif,GOLD,'center','ltr',38,16);else y+=16;
 const rtl=mode==='urdu';
 block(data[mode],rtl?'43px '+urduFont:'italic 39px '+serif,IVORY,'center',rtl?'rtl':'ltr',rtl?94:55,20);
 rule();
 block('MYSTICAL COMMENTARY','bold 32px '+serif,GOLD,'center','ltr',44,12);
 block(data.commentary,'34px '+serif,IVORY,'center','ltr',49,22);
 rule();
 block('sufipulse.com','italic 38px '+serif,IVORY,'center','ltr',48,0);
 block('Share | Let no mystical verse disappear','bold 26px '+serif,GOLD,'center','ltr',36,0);

 const height=Math.ceil(y+PAD);
 if(height>16000)throw Error('This edition is too long for a single image. Use the text sharing option.');
 canvas.width=W;canvas.height=height;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Card renderer unavailable.');
 ctx.fillStyle=BLUE;ctx.fillRect(0,0,W,height);
 ctx.strokeStyle=GOLD;ctx.lineWidth=1.5;
 for(const at of rules){ctx.beginPath();ctx.moveTo(PAD+100,at);ctx.lineTo(W-PAD-100,at);ctx.stroke();}
 for(const l of lines){ctx.font=l.font;ctx.fillStyle=l.fill;ctx.textAlign=l.align;ctx.direction=l.direction;ctx.textBaseline='alphabetic';ctx.fillText(l.text,l.align==='center'?W/2:l.align==='right'?W-PAD:PAD,l.baseline);}
}
export default function LiteraryCard({data,mode}:{data:LiteraryCardData;mode:LiteraryCardMode}){
 const canvas=useRef<HTMLCanvasElement>(null);const [ready,setReady]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{let active=true;setReady(false);setError('');const temp=document.createElement('canvas');renderCard(temp,data,mode).then(()=>{if(!active||!canvas.current)return;const c=canvas.current;c.width=temp.width;c.height=temp.height;c.getContext('2d')?.drawImage(temp,0,0);setReady(true);}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Unable to render the card.');});return()=>{active=false;};},[data,mode]);
 function download(){if(!canvas.current||!ready)return;canvas.current.toBlob(blob=>{if(!blob){setError('Could not export the card.');return;}const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='sufipulse-'+data.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+mode+(data.published?'':'-working-edition')+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);},'image/png');}
 return <div className={styles.literaryCardWrap}>
  <canvas ref={canvas} role="img" aria-label={data.poetName+' literary card, '+mode+', with mystical commentary'} className={styles.literaryCardCanvas} style={{display:ready?'block':'none'}}/>
  {!ready&&!error&&<p role="status">Preparing literary card...</p>}
  {error&&<p role="alert">{error}</p>}
  <button type="button" className={styles.preservationContact} onClick={download} disabled={!ready}><Download size={17} aria-hidden="true"/> {data.published?'Download share card':'Download working-edition card'}</button>
 </div>
}
