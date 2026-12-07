import { createHmac, timingSafeEqual } from "node:crypto";
export const prices = { starter: 4900, pro: 14900, premium: 29900 } as const;
export type PaidPlan = keyof typeof prices;
export function paidPlan(value: unknown): value is PaidPlan {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(prices, value);
}
export function couponCode(value: unknown) {
  return typeof value === "string" && /^[A-Z0-9_-]{4,32}$/.test(value.trim().toUpperCase()) ? value.trim().toUpperCase() : null;
}
export function discountedAmount(plan: PaidPlan, percent: number) {
  if (!Number.isInteger(percent) || percent < 0 || percent > 50) throw new Error("Invalid discount");
  return Math.ceil(prices[plan] * (100-percent)/100);
}
export function verifyStripeSignature(raw: Buffer, header: string, secret: string, now = Date.now()) {
  const parts = header.split(",");
  const stamp = parts.find(p=>p.startsWith("t="))?.slice(2);
  if (!stamp || !/^\d{1,12}$/.test(stamp) || Math.abs(now/1000-Number(stamp))>300) return false;
  const digest = createHmac("sha256",secret).update(stamp+".").update(raw).digest();
  return parts.filter(p=>p.startsWith("v1=")).some(p=>{
    const hex=p.slice(3);
    return /^[a-f0-9]{64}$/i.test(hex) && timingSafeEqual(digest,Buffer.from(hex,"hex"));
  });
}
