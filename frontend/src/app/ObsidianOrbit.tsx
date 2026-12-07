"use client";
import {useRef} from "react";
export default function ObsidianOrbit(){
 const ref=useRef<HTMLDivElement>(null);
 return <div ref={ref} className="obsidian-orbit-scene" aria-hidden="true" onPointerMove={e=>{if(e.pointerType!=="mouse"||!ref.current||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;const r=ref.current.getBoundingClientRect();ref.current.style.setProperty("--rx",((e.clientY-r.top)/r.height-.5)*-14+"deg");ref.current.style.setProperty("--ry",((e.clientX-r.left)/r.width-.5)*18+"deg");}} onPointerLeave={()=>{ref.current?.style.setProperty("--rx","0deg");ref.current?.style.setProperty("--ry","0deg");}}>
 <div className="obsidian-orbit-object"><div className="obsidian-core"><svg viewBox="0 0 100 100" fill="none"><path d="M50 7 91 82H9L50 7Z" stroke="currentColor" strokeWidth="4"/><path d="m50 32 17 30H33L50 32Z" fill="currentColor"/><path d="M50 7v25M9 82l24-20m58 20L67 62" stroke="currentColor" strokeWidth="2"/></svg></div><i/><i/><i/><div className="obsidian-module module-one"><b>01</b><span>Compute</span></div><div className="obsidian-module module-two"><b>02</b><span>Console</span></div><div className="obsidian-module module-three"><b>03</b><span>Monitor</span></div></div><div className="obsidian-orbit-caption">ASTRIX / DEVELOPER INFRASTRUCTURE</div></div>;
}
