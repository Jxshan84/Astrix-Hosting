"use client";
import Link from "next/link";
import {useEffect,useState,type FormEvent} from "react";
type Order={id:string;plan:string;amount:number;status:string;created_at:string};
type Coupon={code:string;percent:number;max_uses:number;expires_at:string;active:number};
type Billing={configured:boolean;testMode:boolean;owner:boolean;prices:Record<string,number>;orders:Order[]};
async function api<T>(path:string,init?:RequestInit):Promise<T>{
  const response=await fetch(path,{...init,cache:"no-store"});const data=await response.json();
  if(!response.ok)throw Error(data.error||"Billing unavailable.");return data as T;
}
export default function BillingPage(){
  const [billing,setBilling]=useState<Billing|null>(null);
  const [coupons,setCoupons]=useState<Coupon[]>([]);
  const [plan,setPlan]=useState("starter"),[coupon,setCoupon]=useState("");
  const [code,setCode]=useState(""),[percent,setPercent]=useState("10"),[limit,setLimit]=useState("10"),[expires,setExpires]=useState("");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;void api<Billing>("/api/billing").then(async data=>{if(active)setBilling(data);if(data.owner){const c=await api<{coupons:Coupon[]}>("/api/billing/coupons");if(active)setCoupons(c.coupons);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
  async function checkout(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setError("");try{const data=await api<{url:string}>("/api/billing/checkout",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({plan,coupon})});window.location.assign(data.url);}catch(e){setError(e instanceof Error?e.message:"Checkout unavailable.");setBusy(false);}}
  async function create(event:FormEvent<HTMLFormElement>){event.preventDefault();setBusy(true);setError("");try{await api("/api/billing/coupons",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code,percent:Number(percent),maxUses:Number(limit),expiresAt:new Date(expires).toISOString()})});setCoupons((await api<{coupons:Coupon[]}>("/api/billing/coupons")).coupons);setCode("");}catch(e){setError(e instanceof Error?e.message:"Coupon creation failed.");}finally{setBusy(false);}}
  async function disable(value:string){setBusy(true);try{await api("/api/billing/coupons/"+encodeURIComponent(value),{method:"DELETE"});setCoupons((await api<{coupons:Coupon[]}>("/api/billing/coupons")).coupons);}catch(e){setError(e instanceof Error?e.message:"Coupon update failed.");}finally{setBusy(false);}}
  return <main className="astrix-workspace"><Link href="/dashboard">← Dashboard</Link><h1>Billing</h1><p>Sandbox only. Test payments do not activate paid hosting plans or charge real money.</p>{error&&<p role="alert">{error}</p>}
    {billing&&<><section className="astrix-workspace-card"><h2>Test checkout</h2><p>{billing.configured?"Test gateway configured.":"Test payment gateway is not configured."}</p><form onSubmit={checkout}><label>Plan <select value={plan} onChange={e=>setPlan(e.target.value)}>{Object.entries(billing.prices).map(([name,amount])=><option value={name} key={name}>{name} · ₹{amount/100}</option>)}</select></label><label>Coupon <input value={coupon} maxLength={32} onChange={e=>setCoupon(e.target.value)}/></label><button disabled={busy||!billing.configured}>Open test checkout</button></form></section>
    <section className="astrix-workspace-card"><h2>Test order history</h2>{billing.orders.map(o=><article key={o.id}><strong>{o.plan} · ₹{o.amount/100}</strong><p>{o.status} · {o.created_at}</p></article>)}{!billing.orders.length&&<p>No test orders.</p>}</section>
    {billing.owner&&<section className="astrix-workspace-card"><h2>Owner coupon management</h2><form onSubmit={create}><label>Code <input value={code} onChange={e=>setCode(e.target.value)} required maxLength={32}/></label><label>Discount % <input type="number" min="1" max="50" value={percent} onChange={e=>setPercent(e.target.value)} required/></label><label>Maximum uses <input type="number" min="1" max="10000" value={limit} onChange={e=>setLimit(e.target.value)} required/></label><label>Expiry <input type="datetime-local" value={expires} onChange={e=>setExpires(e.target.value)} required/></label><button disabled={busy}>Create test coupon</button></form>{coupons.map(c=><article key={c.code}><strong>{c.code} · {c.percent}%</strong><p>{c.active?"Active":"Disabled"} · Expires {c.expires_at}</p><button disabled={busy||!c.active} onClick={()=>void disable(c.code)}>Disable</button></article>)}</section>}</>}
  </main>;
}
