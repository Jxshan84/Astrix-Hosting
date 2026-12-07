import assert from "node:assert/strict";
import {test} from "node:test";
import {randomBytes} from "node:crypto";
import {credentialKey,encryptCredential,decryptCredential,validBotToken,redactCredential} from "./credentialPolicy.js";
test("credential vault encrypts with unique nonces, authenticates records and binds server identity",()=>{
 const key=randomBytes(32),token="test-only-discord-token-value";
 const a=encryptCredential("server-a",token,key),b=encryptCredential("server-a",token,key);
 assert.notEqual(a.iv,b.iv);
 assert.equal(JSON.stringify(a).includes(token),false);
 assert.equal(decryptCredential("server-a",a,key),token);
 assert.throws(()=>decryptCredential("server-b",a,key));
 assert.throws(()=>decryptCredential("server-a",a,randomBytes(32)));
 assert.throws(()=>decryptCredential("server-a",{...a,tag:"00".repeat(16)},key));
});
test("credential validation fails closed and exact tokens are redacted",()=>{
 assert.equal(credentialKey("invalid"),null);
 assert.equal(credentialKey("ab".repeat(32))?.length,32);
 assert.equal(validBotToken("bad token"),false);
 assert.equal(validBotToken("x".repeat(257)),false);
 assert.equal(redactCredential("token=example example","example"),"token=[REDACTED BOT TOKEN] [REDACTED BOT TOKEN]");
});
