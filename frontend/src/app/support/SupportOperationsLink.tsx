"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
export default function SupportOperationsLink(){const [allowed,setAllowed]=useState(false);useEffect(()=>{let active=true;void fetch("/api/support/tickets/capabilities",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(d=>{if(active)setAllowed(d?.staff===true);}).catch(()=>{});return()=>{active=false;};},[]);return allowed?<Link className="obsidian-button secondary" href="/support/dashboard">Support operations</Link>:null;}
