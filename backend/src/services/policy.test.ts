import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac } from "node:crypto";
import { couponCode, discountedAmount, paidPlan, verifyStripeSignature } from "./billingPolicy.js";
import { isolationArgs, runtimeCommand, runtimeNetwork, workloadName, withWorkloadLock } from "./workloadPolicy.js";
test("billing accepts only published plans and calculates discounts in integer minor units",()=>{
  assert.equal(paidPlan("starter"),true);
  assert.equal(paidPlan("constructor"),false);
  assert.equal(paidPlan("free"),false);
  assert.equal(discountedAmount("starter",10),4410);
  assert.equal(discountedAmount("pro",50),7450);
  assert.throws(()=>discountedAmount("premium",51));
  assert.equal(couponCode(" sale_10 "),"SALE_10");
  assert.equal(couponCode("bad/code"),null);
});
test("webhook signature rejects mutated bodies, stale timestamps, and malformed signatures",()=>{
  const raw=Buffer.from('{"livemode":false}'),secret="test-secret",now=1700000000000;
  const stamp=String(now/1000),digest=createHmac("sha256",secret).update(stamp+".").update(raw).digest("hex");
  const header="t="+stamp+",v1="+digest;
  assert.equal(verifyStripeSignature(raw,header,secret,now),true);
  assert.equal(verifyStripeSignature(Buffer.from("{}"),header,secret,now),false);
  assert.equal(verifyStripeSignature(raw,header,secret,now+301000),false);
  assert.equal(verifyStripeSignature(raw,"t="+stamp+",v1=bad",secret,now),false);
});
test("runtime policy denies arbitrary commands, unsafe networks and invalid identifiers",()=>{
  assert.deepEqual(runtimeCommand("node")?.args,["index.js"]);
  assert.deepEqual(runtimeCommand("python")?.args,["-u","index.py"]);
  assert.equal(runtimeCommand("sh"),null);
  assert.throws(()=>runtimeNetwork("host"));
  assert.throws(()=>runtimeNetwork("bridge"));
  assert.throws(()=>runtimeNetwork("container:other"));
  assert.throws(()=>workloadName("../../other"));
  const args=isolationArgs("none");
  for(const value of ["runsc","--read-only","--cap-drop","ALL","no-new-privileges","--pids-limit","--log-driver"])assert.ok(args.includes(value));
});
test("server operation lock rejects simultaneous workspace/workload operations and releases on failure",async()=>{
  let release!:()=>void;
  const pending=withWorkloadLock("server",()=>new Promise<void>(resolve=>{release=resolve;}));
  await assert.rejects(withWorkloadLock("server",async()=>1));
  release();await pending;
  await assert.rejects(withWorkloadLock("server",async()=>{throw Error("failure");}));
  assert.equal(await withWorkloadLock("server",async()=>42),42);
});
