import Database from "better-sqlite3";
import {chmod,link,mkdtemp,rm} from "node:fs/promises";
import path from "node:path";

// SQLite online backup includes committed WAL changes. The destination must
// be new; neither backup nor restore rehearsal can replace an existing DB.
export async function copyVerifiedDatabase(source:string,destination:string){
  if(!path.isAbsolute(source)||!path.isAbsolute(destination)||source===destination)throw Error("Distinct absolute database paths required");
  const temp=await mkdtemp(path.join(path.dirname(destination),".astrix-backup-"));
  const candidate=path.join(temp,"snapshot.db");
  try{
    const db=new Database(source,{readonly:true,fileMustExist:true});
    try{await db.backup(candidate);}finally{db.close();}
    await chmod(candidate,0o600);
    const copy=new Database(candidate,{readonly:true,fileMustExist:true});
    try{
      if(copy.pragma("integrity_check",{simple:true})!=="ok")throw Error("SQLite integrity check failed");
      if((copy.pragma("foreign_key_check") as unknown[]).length)throw Error("SQLite foreign key check failed");
    }finally{copy.close();}
    await link(candidate,destination); // atomic, fails if destination already exists
  }finally{await rm(temp,{recursive:true,force:true});}
}
