import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {runtimeDnsArgs} from "./workloadPolicy.js";
test("named sandbox network requires approved read-only resolver; default isolation stays networkless",()=>{
 const dir=mkdtempSync(path.join(tmpdir(),"astrix-dns-")),file=path.join(dir,"resolv.conf");
 try{
  assert.deepEqual(runtimeDnsArgs("none","invalid"),[]);
  assert.throws(()=>runtimeDnsArgs("astrix-egress-test",""));
  assert.throws(()=>runtimeDnsArgs("astrix-egress-test","/tmp/unsafe,bind"));
  writeFileSync(file,"nameserver 127.0.0.11\n",{mode:0o644});
  assert.throws(()=>runtimeDnsArgs("astrix-egress-test",file));
  writeFileSync(file,"nameserver 192.0.2.1\n");
  assert.deepEqual(runtimeDnsArgs("astrix-egress-test",file),["--mount","type=bind,source="+file+",target=/etc/resolv.conf,readonly"]);
  const alias=path.join(dir,"alias");symlinkSync(file,alias);
  assert.throws(()=>runtimeDnsArgs("astrix-egress-test",alias));
  writeFileSync(file,"nameserver 192.0.2.1\nsearch private.example\n");
  assert.throws(()=>runtimeDnsArgs("astrix-egress-test",file));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
