import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { db } from "../db/database.js";
import { frontendRedirect } from "../config.js";
import { requireAuth, requireOwner, requireUnrestrictedAccount, rateLimitUserAction, type AuthRequest } from "../middleware/auth.js";
import { prices, paidPlan, couponCode, discountedAmount, verifyStripeSignature } from "../services/billingPolicy.js";
import { recordAudit } from "../services/audit.js";
const router = Router();
function config() {
  const key = process.env.STRIPE_TEST_SECRET_KEY;
  const secret = process.env.STRIPE_TEST_WEBHOOK_SECRET;
  return process.env.ASTRIX_BILLING_TEST_MODE === "true" && key?.startsWith("sk_test_") && secret?.startsWith("whsec_") ? {key,secret} : null;
}
type Order={id:string;user_id:number;plan:string;amount:number;status:string;provider_session:string|null};
export  async function stripeWebhook(req:Request,res:Response) {
  const cfg=config();
  if(!cfg)return res.status(503).json({error:"Test checkout unavailable."});
  if(!Buffer.isBuffer(req.body)||!verifyStripeSignature(req.body,req.header("stripe-signature")||"",cfg.secret))return res.status(400).json({error:"Invalid webhook."});
  try {
    const event=JSON.parse(req.body.toString("utf8"));
    if(event.livemode!==false||!["checkout.session.completed","checkout.session.expired"].includes(event.type))return res.json({received:true});
    const session=event.data?.object;
    if(!session||session.livemode!==false||typeof session.id!=="string"||!session.id.startsWith("cs_test_")||typeof session.metadata?.astrix_order_id!=="string")return res.status(400).json({error:"Invalid checkout event."});
    (await db.transaction( async ()=>{
      const order=(await db.prepare("SELECT * FROM billing_orders WHERE id=?").get(session.metadata.astrix_order_id)) as Order|undefined;
      if(!order||order.status!=="pending"||(order.provider_session&&order.provider_session!==session.id))return;
      if(session.currency!=="inr"||session.amount_total!==order.amount||session.mode!=="payment")throw Error("Checkout mismatch");
      if(event.type==="checkout.session.completed"&&session.payment_status==="paid"){
        (await db.prepare("UPDATE billing_orders SET status='paid',provider_session=?,updated_at=? WHERE id=? AND status='pending'").run(session.id,new Date().toISOString(),order.id));
        (await recordAudit("billing.test_payment_confirmed",null,order.user_id,{orderId:order.id}));
      }else if(event.type==="checkout.session.expired"){
        (await db.prepare("UPDATE billing_orders SET status='expired',provider_session=?,updated_at=? WHERE id=? AND status='pending'").run(session.id,new Date().toISOString(),order.id));
      }
    }).immediate());
    return res.json({received:true});
  }catch{return res.status(400).json({error:"Checkout event could not be processed."});}
}
router.use(requireAuth,requireUnrestrictedAccount);
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
router.get("/", async (req:AuthRequest,res)=>res.json({testMode:true,configured:Boolean(config()),prices,owner:req.userRole==="owner",orders:(await db.prepare("SELECT id,plan,amount,status,created_at FROM billing_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 30").all(req.userId))}));
router.get("/coupons",requireOwner, async (_req,res)=>res.json({coupons:(await db.prepare("SELECT code,percent,max_uses,expires_at,active FROM billing_coupons ORDER BY expires_at DESC LIMIT 100").all())}));
router.post("/coupons",requireOwner, async (req:AuthRequest,res)=>{
  const code=couponCode(req.body?.code),percent=req.body?.percent,max=req.body?.maxUses,expires=req.body?.expiresAt;
  if(!code||!Number.isInteger(percent)||percent<1||percent>50||!Number.isInteger(max)||max<1||max>10000||typeof expires!=="string"||!Number.isFinite(Date.parse(expires))||Date.parse(expires)<=Date.now())return res.status(400).json({error:"Invalid coupon settings."});
  const result=(await db.prepare("INSERT OR IGNORE INTO billing_coupons(code,percent,max_uses,expires_at) VALUES (?,?,?,?)").run(code,percent,max,new Date(expires).toISOString()));
  if(!result.changes)return res.status(409).json({error:"Coupon code already exists."});
  (await recordAudit("billing.coupon_created",req.userId??null,null,{code,percent,max}));
  return res.status(201).json({created:true});
});
router.delete("/coupons/:code",requireOwner, async (req:AuthRequest,res)=>{
  const code=couponCode(req.params.code);
  if(!code)return res.status(400).json({error:"Invalid coupon."});
  (await db.prepare("UPDATE billing_coupons SET active=0 WHERE code=?").run(code));
  (await recordAudit("billing.coupon_disabled",req.userId??null,null,{code}));
  return res.json({disabled:true});
});
router.post("/checkout",rateLimitUserAction("billing_checkout"),async(req:AuthRequest,res)=>{
  const cfg=config();if(!cfg)return res.status(503).json({error:"Test checkout is not configured."});
  const plan=req.body?.plan;if(!paidPlan(plan))return res.status(400).json({error:"Invalid plan."});
  const requested=req.body?.coupon;
  const code=requested?couponCode(requested):null;
  if(requested&&!code)return res.status(400).json({error:"Invalid coupon."});
  const userId=req.userId!;
  const id=randomUUID(),now=new Date().toISOString();
  let amount:number;
  try{
    amount=(await db.transaction( async ()=>{
      if((await db.prepare("SELECT 1 FROM billing_orders WHERE user_id=? AND status='pending'").get(userId)))throw Error("Pending checkout exists.");
      let discount=0;
      if(code){
        const row=(await db.prepare("SELECT percent,max_uses FROM billing_coupons WHERE code=? AND active=1 AND expires_at>?").get(code,now)) as {percent:number;max_uses:number}|undefined;
        if(!row)throw Error("Coupon unavailable.");
        const count=(await db.prepare("SELECT COUNT(*) AS n FROM billing_orders WHERE coupon_code=? AND status IN ('pending','paid')").get(code)) as {n:number};
        if(count.n>=row.max_uses||(await db.prepare("SELECT 1 FROM billing_orders WHERE coupon_code=? AND user_id=? AND status IN ('pending','paid')").get(code,userId)))throw Error("Coupon unavailable.");
        discount=row.percent;
      }
      const total=discountedAmount(plan,discount);
      (await db.prepare("INSERT INTO billing_orders(id,user_id,plan,amount,coupon_code,status,created_at,updated_at) VALUES (?,?,?,?,?,'pending',?,?)").run(id,userId,plan,total,code,now,now));
      return total;
    }).immediate());
  }catch{return res.status(409).json({error:"Coupon unavailable or a pending checkout already exists."});}
  try{
    const body=new URLSearchParams({
      mode:"payment","payment_method_types[0]":"card",
      "line_items[0][quantity]":"1","line_items[0][price_data][currency]":"inr",
      "line_items[0][price_data][unit_amount]":String(amount),
      "line_items[0][price_data][product_data][name]":"Astrix "+plan+" (TEST ONLY)",
      "metadata[astrix_order_id]":id,
      success_url:frontendRedirect("/billing?result=return"),cancel_url:frontendRedirect("/billing?result=cancel"),
    });
    const response=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+cfg.key,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":id},body,signal:AbortSignal.timeout(15000)});
    if(!response.ok){
      if(response.status===400||response.status===401||response.status===403)(await db.prepare("UPDATE billing_orders SET status='failed',updated_at=? WHERE id=? AND status='pending'").run(new Date().toISOString(),id));
      return res.status(503).json({error:"Test checkout provider unavailable."});
    }
    const session=await response.json() as {id:string;url:string;livemode:boolean};
    if(session.livemode!==false||!session.id?.startsWith("cs_test_")||new URL(session.url).origin!=="https://checkout.stripe.com")throw Error("Invalid provider response");
    (await db.prepare("UPDATE billing_orders SET provider_session=?,updated_at=? WHERE id=? AND (provider_session IS NULL OR provider_session=?)").run(session.id,new Date().toISOString(),id,session.id));
    return res.json({url:session.url});
  }catch{return res.status(503).json({error:"Checkout confirmation unavailable; the pending order is retained for reconciliation."});}
});
export default router;
