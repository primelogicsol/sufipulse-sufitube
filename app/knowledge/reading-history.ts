'use client';
export const readingKey=(poet:string,slug:string)=>poet+'/'+slug;
const key='gkslri-reading-history-v1';
export function readHistory():Record<string,boolean>{try{const a=JSON.parse(localStorage.getItem(key)||'{}');return a&&typeof a==='object'&&!Array.isArray(a)?a:{}}catch{return {}}}
export function markOpened(poet:string,slug:string){try{const a=readHistory();a[readingKey(poet,slug)]=true;localStorage.setItem(key,JSON.stringify(a));window.dispatchEvent(new Event('gkslri-reading-change'));}catch{}}
export function saveCollectionPosition(poet:string,view:string,page:number,slug:string,query:string,theme:string){try{sessionStorage.setItem('gkslri-position-'+poet,JSON.stringify({view,page,slug,query,theme}));}catch{}}
export function getCollectionPosition(poet:string){try{return JSON.parse(sessionStorage.getItem('gkslri-position-'+poet)||'null') as {view:string;page:number;slug:string;query:string;theme:string}|null}catch{return null}}
