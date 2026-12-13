// Minimal compatibility declaration for the Node 24 built-in SQLite API.
// The workspace intentionally retains its frozen @types/node 20 dependency.
declare module 'node:sqlite' {
 type SQLValue = string | number | bigint | null | Uint8Array;
 interface StatementSync {
  get(...params:SQLValue[]):Record<string,unknown>|undefined;
  all(...params:SQLValue[]):Record<string,unknown>[];
  run(...params:SQLValue[]):{changes:number|bigint;lastInsertRowid:number|bigint};
 }
 export class DatabaseSync {
  constructor(location:string,options?:{readOnly?:boolean});
  exec(sql:string):void;
  prepare(sql:string):StatementSync;
  close():void;
 }
}