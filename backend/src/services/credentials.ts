import {db} from "../db/database.js";
import {credentialKey,encryptCredential,decryptCredential} from "./credentialPolicy.js";
type Encrypted={iv:string;ciphertext:string;tag:string;updated_at:string};
 async function row(id:string){return (await db.prepare("SELECT iv,ciphertext,tag,updated_at FROM workload_credentials WHERE server_id=?").get(id)) as Encrypted|undefined;}
export  async function credentialStatus(id:string){const value=(await row(id));return {available:Boolean(credentialKey()),stored:Boolean(value),updatedAt:value?.updated_at??null};}
export  async function storeCredential(id:string,value:string){
  const key=credentialKey();if(!key)throw Error("Credential encryption unavailable");
  const encrypted=encryptCredential(id,value,key);
  (await db.prepare("INSERT INTO workload_credentials VALUES (?,?,?,?,?) ON CONFLICT(server_id) DO UPDATE SET iv=excluded.iv,ciphertext=excluded.ciphertext,tag=excluded.tag,updated_at=excluded.updated_at").run(id,encrypted.iv,encrypted.ciphertext,encrypted.tag,new Date().toISOString()));
}
export  async function readCredential(id:string){
  const value=(await row(id));if(!value)return null;
  const key=credentialKey();if(!key)throw Error("Credential encryption unavailable");
  return decryptCredential(id,value,key);
}
export  async function deleteCredential(id:string){(await db.prepare("DELETE FROM workload_credentials WHERE server_id=?").run(id));}
