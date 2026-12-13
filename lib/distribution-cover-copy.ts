export type CoverCopy={title:string;urduHeadline:string;englishHook:string;englishSubheading:string;artworkSha256:string};
export function validateCoverCopy(raw:unknown,expectedTitle:string,expectedSha:string):CoverCopy{
 if(!raw||typeof raw!=='object')throw new Error('APPROVED_COVER_COPY_REQUIRED');
 const r=raw as Record<string,unknown>;
 const clean=(key:string,max:number)=>{
  const x=r[key];if(typeof x!=='string'||!x.trim()||x.length>max||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x))throw new Error('INVALID_COVER_COPY');
  return x.trim();
 };
 const title=clean('title',100),urduHeadline=clean('urduHeadline',180),englishHook=clean('englishHook',180),englishSubheading=clean('englishSubheading',240);
 if(title!==expectedTitle.trim()||r.artworkSha256!==expectedSha||!/^[a-f0-9]{64}$/.test(expectedSha)||!/\p{Script=Arabic}/u.test(urduHeadline))throw new Error('COVER_COPY_IDENTITY_MISMATCH');
 return {title,urduHeadline,englishHook,englishSubheading,artworkSha256:expectedSha};
}