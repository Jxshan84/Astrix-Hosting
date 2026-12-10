import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
export function credentialKey(value=process.env.ASTRIX_CREDENTIAL_KEY) {
  if(typeof value!=="string"||!/^[a-fA-F0-9]{64}$/.test(value))return null;
  return Buffer.from(value,"hex");
}
export function validBotToken(value:unknown):value is string {
  return typeof value==="string"&&value.length>=20&&value.length<=256&&/^[A-Za-z0-9_.-]+$/.test(value);
}
function aad(id:string){return Buffer.from("astrix-bot-token:v1:"+id);}
export function encryptCredential(id:string,value:string,key:Buffer){
  if(!validBotToken(value)||key.length!==32)throw Error("Invalid credential configuration");
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(aad(id));
  const data=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return {iv:iv.toString("hex"),ciphertext:data.toString("hex"),tag:cipher.getAuthTag().toString("hex")};
}
export function decryptCredential(id:string,record:{iv:string;ciphertext:string;tag:string},key:Buffer){
  const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(record.iv,"hex"));
  decipher.setAAD(aad(id));decipher.setAuthTag(Buffer.from(record.tag,"hex"));
  return Buffer.concat([decipher.update(Buffer.from(record.ciphertext,"hex")),decipher.final()]).toString("utf8");
}
export function redactCredential(logs:string,value:string|null){
  return value?logs.split(value).join("[REDACTED BOT TOKEN]"):logs;
}
