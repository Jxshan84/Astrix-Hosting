"use client";
import {useState} from "react";
export const discordInvite="https://discord.gg/tSmbepQSc3";
export const supportEmail="sasukeuchicha46535@gmail.com";
export default function SupportContacts(){
 const [status,setStatus]=useState("");
 async function copy(){try{await navigator.clipboard.writeText(supportEmail);setStatus("Email copied.");}catch{setStatus("Copy unavailable. Select the email address to copy.");}}
 return <div className="obsidian-contact"><a className="obsidian-button" href={discordInvite} target="_blank" rel="noopener noreferrer">Support Discord ↗</a><a className="obsidian-button secondary" href={"mailto:"+supportEmail}>Contact Support</a><span className="obsidian-email">{supportEmail}</span><button type="button" onClick={()=>void copy()}>Copy email</button><small role="status">{status}</small></div>;
}
