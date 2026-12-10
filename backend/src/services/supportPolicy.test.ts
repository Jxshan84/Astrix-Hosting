import assert from "node:assert/strict";
import {test} from "node:test";
import {attachmentType,safeFilename,maxAttachmentBytes,boundedText} from "./supportPolicy.js";
test("support validates file types, byte limits and traversal-safe download names",()=>{
 assert.equal(attachmentType(Buffer.from([137,80,78,71,13,10,26,10]),"image/png"),true);
 assert.equal(attachmentType(Buffer.from("<svg/>"),"image/png"),false);
 assert.equal(attachmentType(Buffer.from("%PDF-1.7"),"application/pdf"),true);
 assert.equal(attachmentType(Buffer.alloc(maxAttachmentBytes+1),"image/png"),false);
 assert.equal(safeFilename("../image.png"),null);assert.equal(safeFilename("a\r\n.png"),null);
 assert.equal(safeFilename("screenshot.png"),"screenshot.png");
 assert.equal(boundedText(" x ",1),"x");assert.equal(boundedText("xx",1),null);
});
