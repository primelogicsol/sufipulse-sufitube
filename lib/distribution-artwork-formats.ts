export const ARTWORK_FORMATS = {
 landscape:{width:1920,height:1080,label:'16:9'},
 portrait:{width:1080,height:1920,label:'9:16'},
 square:{width:1080,height:1080,label:'1:1'},
 feed:{width:1080,height:1350,label:'4:5'},
} as const;
export type ArtworkFormat=keyof typeof ARTWORK_FORMATS;
export function artworkFit(sw:number,sh:number,format:ArtworkFormat){
 if(!Number.isInteger(sw)||!Number.isInteger(sh)||sw<1||sh<1||!Object.hasOwn(ARTWORK_FORMATS,format))throw new Error('INVALID_ARTWORK_DIMENSIONS');
 const {width,height}=ARTWORK_FORMATS[format],scale=Math.min(width/sw,height/sh);
 const w=Math.max(1,Math.min(width,Math.round(sw*scale))),h=Math.max(1,Math.min(height,Math.round(sh*scale)));
 return {width,height,w,h,left:Math.floor((width-w)/2),top:Math.floor((height-h)/2)};
}