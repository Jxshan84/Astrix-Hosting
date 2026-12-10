"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
export default function SupportUnread(){
 const [count,setCount]=useState(0);
 useEffect(()=>{let active=true;async function load(){try{const r=await fetch("/api/support/tickets/unread",{cache:"no-store"});if(!r.ok)throw Error();const d=await r.json();if(active)setCount(Number(d.unread)||0);}catch{if(active)setCount(0);}}void load();const timer=setInterval(()=>void load(),15000);return()=>{active=false;clearInterval(timer);};},[]);
 return <Link href="/support">Support{count>0?<span className="obsidian-pill"> {count} unread</span>:null}</Link>;
}
