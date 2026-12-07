export const categories=["general","hosting","billing","technical","account"] as const;
export const statuses=["open","pending","in-progress","resolved","closed"] as const;
export const kinds=["standard","bug","premium"] as const;
export const severities=["low","medium","high","critical"] as const;
export const sections=["homepage","auth","dashboard","server","console","files","support","billing","staff","other"] as const;
export const maxAttachmentBytes=2*1024*1024;
export function boundedText(value:unknown,max:number){return typeof value==="string"&&value.trim()&&value.trim().length<=max?value.trim():null;}
export function attachmentType(data:Buffer,mime:string){
  if(!data.length||data.length>maxAttachmentBytes)return false;
  if(mime==="image/png")return data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(mime==="image/jpeg")return data.length>=4&&data[0]===255&&data[1]===216&&data[2]===255&&data[data.length-2]===255&&data[data.length-1]===217;
  if(mime==="image/webp")return data.length>=12&&data.toString("ascii",0,4)==="RIFF"&&data.toString("ascii",8,12)==="WEBP";
  if(mime==="application/pdf")return data.toString("ascii",0,5)==="%PDF-";
  return false;
}
export function safeFilename(name:unknown){return typeof name==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,99}$/.test(name)?name:null;}
