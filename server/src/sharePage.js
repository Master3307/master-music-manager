// The public pages of a share: the music page (a hero, the songs, a player bar like the app's), an artist page, and the
// key / error pages. Plain HTML, CSS and a little script (no framework, nothing to load), made to read well on a phone.
import { REPO_URL, AUTHOR_URL } from './config.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fmt = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const ICON = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10-6.5a1 1 0 0 0 0-1.72l-10-6.5A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5.7v12.6a1 1 0 0 1-1.55.84L9.6 13a1 1 0 0 1 0-1.68l8.85-5.5A1 1 0 0 1 20 5.7z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5.7v12.6a1 1 0 0 0 1.55.84L14.4 13a1 1 0 0 0 0-1.68L5.55 5.86A1 1 0 0 0 4 5.7z" fill="currentColor"/></svg>',
  vol: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.6l4.4 3.7V5.8L7.6 9.5H4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.6l4.4 3.7V5.8L7.6 9.5H4z" fill="currentColor"/><path d="M16 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3.5c2 0 3.3 1 4.6 3l2 3c1.3 2 2.6 3 4.6 3H21m0 0l-3-3m3 3l-3 3M3 17h3.5c1.2 0 2.2-.4 3-1.1M21 7h-3.4c-1.2 0-2.2.4-3 1.1M21 7l-3-3m3 3l-3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dl: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  radio: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2m14.2-14.2a10 10 0 0 1 0 14.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

const CSS = `
:root{--bg:#0e0c14;--fg:#f3f0fa;--mut:#a9a2bb;--card:rgba(255,255,255,.055);--card2:rgba(255,255,255,.09);--line:rgba(255,255,255,.09);--acc:#8b5cf6;--acc-soft:color-mix(in oklab,var(--acc) 22%,transparent);color-scheme:dark}
@media(prefers-color-scheme:light){:root{--bg:#f6f4fb;--fg:#1c1926;--mut:#6a627a;--card:rgba(255,255,255,.72);--card2:rgba(255,255,255,.95);--line:rgba(30,20,60,.09);color-scheme:light}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column;overflow-x:hidden}
body.has-bar{padding-bottom:116px}
a{color:inherit}
svg{width:1em;height:1em;display:block}
.amb{position:fixed;inset:-90px;background-size:cover;background-position:center;filter:blur(80px) saturate(1.5);opacity:.42;z-index:-1;transform:scale(1.1)}
.amb::after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,transparent 10%,var(--bg) 78%)}
.top{display:flex;align-items:center;gap:10px;width:min(980px,100% - 32px);margin:0 auto;padding:16px 0}
.brand{display:flex;align-items:center;gap:9px;font-weight:650;letter-spacing:-.01em;text-decoration:none;min-width:0}
.brand img{width:26px;height:26px;border-radius:7px}.brand span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.top .grow{flex:1}
.wrap{width:min(980px,100% - 32px);margin:8px auto 32px;flex:1}
.hero{display:grid;grid-template-columns:232px minmax(0,1fr);gap:28px;align-items:end;padding:14px 0 6px}
.art{width:232px;height:232px;border-radius:16px;object-fit:cover;background:var(--card2);box-shadow:0 28px 70px -24px rgba(0,0,0,.7)}
.art.round{border-radius:50%}
.info{min-width:0}
.kind{display:inline-flex;align-items:center;gap:6px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--mut);font-weight:650}
h1{font-size:clamp(28px,5.4vw,54px);line-height:1.04;margin:.18em 0 .1em;letter-spacing:-.025em;overflow-wrap:anywhere}
.sub{margin:0;font-size:17px;font-weight:550}.sub a,.tt small a{text-decoration:none}.sub a:hover,.tt small a:hover{text-decoration:underline;text-underline-offset:3px}
.facts,.desc{color:var(--mut);margin:.45em 0 0}
.desc{max-width:62ch;white-space:pre-line}
.actions{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}
.btn{font:inherit;font-weight:600;white-space:nowrap;display:inline-flex;align-items:center;gap:8px;min-height:42px;padding:0 20px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer;text-decoration:none;transition:transform .15s,background .15s}
.btn svg{font-size:18px}.btn:hover{background:var(--card2)}.btn:active{transform:scale(.97)}
.btn.primary{background:var(--acc);border-color:transparent;color:#fff}.btn.primary:hover{background:color-mix(in oklab,var(--acc) 88%,#fff)}
.btn.icon{padding:0;width:42px;justify-content:center}
.btn:focus-visible,.pl:focus-visible,input:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.tracks{list-style:none;margin:26px 0 0;padding:6px;background:var(--card);border:1px solid var(--line);border-radius:18px;backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px)}
.track{display:grid;grid-template-columns:40px 44px minmax(0,1fr) auto auto;gap:12px;align-items:center;padding:7px 10px 7px 4px;border-radius:12px;cursor:pointer}
.track:hover{background:var(--card2)}
.pl{all:unset;box-sizing:border-box;width:36px;height:36px;display:grid;place-items:center;border-radius:50%;cursor:pointer;color:var(--mut);font-variant-numeric:tabular-nums;font-size:13px;position:relative}
.pl svg{position:absolute;font-size:17px;opacity:0;color:var(--fg)}
.track:hover .pl span,.track.playing .pl span{opacity:0}.track:hover .pl svg,.track.playing .pl svg{opacity:1}
.track.playing .pl svg{color:var(--acc)}
.th{width:44px;height:44px;border-radius:8px;object-fit:cover;background:var(--card2)}
.tt{min-width:0;display:flex;flex-direction:column}
.tt b{font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tt small{color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.track.playing .tt b{color:var(--acc)}
.dur{color:var(--mut);font-variant-numeric:tabular-nums;font-size:13px}
.dlb{width:34px;height:34px;display:grid;place-items:center;border-radius:50%;color:var(--mut);text-decoration:none;font-size:18px}.dlb:hover{background:var(--line);color:var(--fg)}
.section{margin:34px 0 10px;font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--mut);font-weight:650}
.albums{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px}
.alb img{width:100%;height:auto;aspect-ratio:1;border-radius:12px;object-fit:cover;background:var(--card2);display:block}
.alb b{display:block;margin-top:7px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.alb small{color:var(--mut)}
.bio{max-width:70ch;color:var(--mut);margin:.6em 0 0}
.note{color:var(--mut);font-size:13px;margin:10px 0 0}
.pbar{position:fixed;left:0;right:0;bottom:0;z-index:20;padding:10px max(16px,env(safe-area-inset-right)) calc(10px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:color-mix(in oklab,var(--bg) 78%,transparent);backdrop-filter:blur(26px) saturate(1.4);-webkit-backdrop-filter:blur(26px) saturate(1.4);border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,1.5fr) minmax(0,1fr);gap:18px;align-items:center}
.pbar[hidden]{display:none}
.pm{display:flex;align-items:center;gap:12px;min-width:0}.pm img{width:54px;height:54px;border-radius:9px;object-fit:cover;background:var(--card2);flex:none}
.pm div{min-width:0;display:flex;flex-direction:column}.pm b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}.pm small{color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pc{display:flex;flex-direction:column;gap:6px;align-items:center}
.ctl{display:flex;align-items:center;gap:6px}
.cb{all:unset;box-sizing:border-box;width:38px;height:38px;display:grid;place-items:center;border-radius:50%;cursor:pointer;color:var(--mut);font-size:20px}.cb:hover{color:var(--fg);background:var(--line)}.cb.on{color:var(--acc)}
.cb.big{width:46px;height:46px;background:var(--acc);color:#fff;font-size:22px}.cb.big:hover{background:color-mix(in oklab,var(--acc) 88%,#fff);color:#fff}
.cb:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.sk{display:flex;align-items:center;gap:10px;width:100%;font-size:11.5px;color:var(--mut);font-variant-numeric:tabular-nums}.sk span{min-width:34px;text-align:center}
input[type=range]{-webkit-appearance:none;appearance:none;flex:1;height:18px;background:transparent;margin:0;cursor:pointer;--p:0%}
input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(to right,var(--acc) var(--p),var(--line) var(--p))}
input[type=range]::-moz-range-track{height:4px;border-radius:99px;background:var(--line)}input[type=range]::-moz-range-progress{height:4px;border-radius:99px;background:var(--acc)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:var(--fg);margin-top:-4.5px;border:0;opacity:0;transition:opacity .15s}
input[type=range]::-moz-range-thumb{width:13px;height:13px;border-radius:50%;background:var(--fg);border:0;opacity:0}
input[type=range]:hover::-webkit-slider-thumb,input[type=range]:focus-visible::-webkit-slider-thumb{opacity:1}
.pv{display:flex;align-items:center;gap:8px;justify-content:flex-end}.pv input{flex:0 1 130px;min-width:70px}.pv .pct{font-size:11.5px;color:var(--mut);min-width:34px;text-align:right;font-variant-numeric:tabular-nums}
.live[hidden]{display:none}.live{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;letter-spacing:.08em;color:var(--mut)}.live i{width:7px;height:7px;border-radius:50%;background:#ef4444}
.gate{margin:12vh auto 0;max-width:400px;text-align:center;padding:0 4px}
.gate .ic{width:64px;height:64px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;background:var(--acc-soft);color:var(--acc);font-size:30px}
.gate h1{font-size:28px;margin:.1em 0 .2em}.gate p{color:var(--mut);margin:.2em 0 0}
.gate form{display:flex;gap:8px;margin-top:22px;flex-wrap:wrap;justify-content:center}
.gate input[type=password],.gate input[type=text]{flex:1;min-width:0;font:inherit;padding:11px 16px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
.err{color:#f87171;margin-top:10px}
footer{text-align:center;padding:22px 16px;color:var(--mut);font-size:13px}footer a{color:inherit}
@media(max-width:720px){
 .top .btn{padding:0;width:42px;justify-content:center}.top .btn .lbl{display:none}
 body.has-bar{padding-bottom:150px}
 .hero{grid-template-columns:1fr;justify-items:center;text-align:center;gap:18px}.art{width:min(70vw,260px);height:min(70vw,260px)}.actions{justify-content:center}.desc,.bio{margin-inline:auto}
 .track{grid-template-columns:34px 44px minmax(0,1fr) auto;gap:10px}.track .dlb{display:none}
 .pbar{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"m c" "s s";row-gap:2px;padding-top:6px}
 .pm{grid-area:m}.pm img{width:46px;height:46px}.pc{display:contents}.ctl{grid-area:c}.sk{grid-area:s}.pv{display:none;grid-column:1/-1;justify-content:center}
 .pbar.vol .pv{display:flex}.cb.mob{display:grid}
 .cb.shuf,.cb.prev{display:none}
}
@media(min-width:721px){.cb.mob{display:none}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

/** The player: a bar along the bottom with the song, the buttons and position, and the volume (25% to start with, kept on this device). */
const PLAYER_JS = `
(function(){
var base=__BASE__,items=[].slice.call(document.querySelectorAll('li.track')),a=document.getElementById('audio'),bar=document.getElementById('pbar'),
 seek=document.getElementById('seek'),vol=document.getElementById('vol'),cur=-1,shuf=false,KEY='mmm-share-volume';
if(!a)return;
var fmt=function(s){s=Math.floor(s||0);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
var paint=function(el){el.style.setProperty('--p',(el.value/el.max*100)+'%')};
var vstore=function(){try{return localStorage.getItem(KEY)}catch(e){return null}};
var v0=vstore();a.volume=v0!==null&&isFinite(+v0)?Math.min(1,Math.max(0,+v0)):0.25;
var drawVol=function(){var v=a.muted?0:a.volume;vol.value=Math.round(v*100);paint(vol);document.getElementById('pct').textContent=Math.round(v*100)+'%';
 document.getElementById('mute').innerHTML=(v===0?document.getElementById('i-mute'):document.getElementById('i-vol')).innerHTML};
vol.oninput=function(){a.muted=false;a.volume=vol.value/100;try{localStorage.setItem(KEY,String(a.volume))}catch(e){}drawVol()};
document.getElementById('mute').onclick=function(){a.muted=!a.muted;drawVol()};
var vb=document.getElementById('volbtn');if(vb)vb.onclick=function(){bar.classList.toggle('vol')};
drawVol();
function meta(li){return{title:li.querySelector('.tt b').textContent,artist:(li.querySelector('.tt small')||{}).textContent||'',cover:li.dataset.cover}}
function play(i){
 var li=items[i];if(!li)return;cur=i;
 items.forEach(function(x){x.classList.toggle('playing',x===li)});
 var radio=li.dataset.radio;a.src=radio||base+'/stream/'+li.dataset.n;a.play().catch(function(){});
 bar.hidden=false;document.body.classList.add('has-bar');
 var m=meta(li);document.getElementById('nt').textContent=m.title;document.getElementById('na').textContent=m.artist;document.getElementById('nc').src=m.cover;
 document.getElementById('seekrow').style.visibility=radio?'hidden':'visible';document.getElementById('livetag').hidden=!radio;
 if('mediaSession' in navigator){navigator.mediaSession.metadata=new MediaMetadata({title:m.title,artist:m.artist,artwork:[{src:m.cover,sizes:'600x600'}]})}
}
function step(d){if(!items.length)return;if(shuf&&d>0&&items.length>1){var n;do{n=Math.floor(Math.random()*items.length)}while(n===cur);return play(n)}var n=cur+d;if(n<0)n=0;if(n>=items.length){a.pause();return}play(n)}
items.forEach(function(li,i){
 li.addEventListener('click',function(e){if(e.target.closest('a'))return;if(i===cur){a.paused?a.play():a.pause()}else play(i)});
 li.querySelector('.pl').addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();if(i===cur){a.paused?a.play():a.pause()}else play(i)}});
});
var pp=function(){cur<0?play(0):a.paused?a.play():a.pause()};
['play','pp'].forEach(function(id){var el=document.getElementById(id);if(el)el.onclick=pp});
var sh=document.getElementById('shuffle');if(sh)sh.onclick=function(){shuf=!shuf;sh.classList.toggle('on',shuf);var s2=document.getElementById('shuf2');if(s2)s2.classList.toggle('on',shuf);if(cur<0&&shuf)play(Math.floor(Math.random()*items.length))};
var s2=document.getElementById('shuf2');if(s2)s2.onclick=function(){shuf=!shuf;s2.classList.toggle('on',shuf);if(sh)sh.classList.toggle('on',shuf)};
document.getElementById('prev').onclick=function(){if(a.currentTime>3)a.currentTime=0;else step(-1)};
document.getElementById('next').onclick=function(){step(1)};
a.onplay=function(){document.getElementById('pp').innerHTML=document.getElementById('i-pause').innerHTML;var p=document.getElementById('play');if(p){p.querySelector('.lbl').textContent='Pause';p.querySelector('svg').outerHTML=document.getElementById('i-pause').innerHTML}};
a.onpause=function(){document.getElementById('pp').innerHTML=document.getElementById('i-play').innerHTML;var p=document.getElementById('play');if(p){p.querySelector('.lbl').textContent='Play';p.querySelector('svg').outerHTML=document.getElementById('i-play').innerHTML}};
a.ontimeupdate=function(){if(a.duration&&isFinite(a.duration)){seek.value=a.currentTime/a.duration*1000;paint(seek)}document.getElementById('tn').textContent=fmt(a.currentTime);document.getElementById('td').textContent=isFinite(a.duration)?fmt(a.duration):''};
seek.oninput=function(){if(a.duration){a.currentTime=seek.value/1000*a.duration}paint(seek)};
a.onended=function(){step(1)};
a.onerror=function(){document.getElementById('na').textContent='This song can’t be played right now'};
document.addEventListener('keydown',function(e){if(/INPUT|TEXTAREA/.test((e.target||{}).tagName))return;if(e.code==='Space'&&cur>=0){e.preventDefault();a.paused?a.play():a.pause()}else if(e.key==='ArrowRight'&&cur>=0)a.currentTime+=5;else if(e.key==='ArrowLeft'&&cur>=0)a.currentTime-=5});
if('mediaSession' in navigator){navigator.mediaSession.setActionHandler('nexttrack',function(){step(1)});navigator.mediaSession.setActionHandler('previoustrack',function(){step(-1)})}
var cp=document.getElementById('copy');if(cp)cp.onclick=function(){var u=location.origin+location.pathname;var done=function(){var l=cp.querySelector('.lbl');if(l){l.textContent='Copied';setTimeout(function(){l.textContent='Copy link'},1500)}};
 if(navigator.share&&matchMedia('(max-width:720px)').matches){navigator.share({title:document.title,url:u}).catch(function(){})}else if(navigator.clipboard){navigator.clipboard.writeText(u).then(done)}};
[].forEach.call(document.querySelectorAll('img[data-fb]'),function(im){im.addEventListener('error',function(){im.onerror=null;im.src='/share-placeholder.svg'})});
var q=new URLSearchParams(location.search).get('play');if(q!==null&&items[+q])setTimeout(function(){play(+q)},50);
})();`;

export function shell(ctx, { title, description, image, type, audio, body, robots = 'noindex', script = '' }) {
  const { site, url, accent } = ctx;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · ${esc(site)}</title>
<meta name="robots" content="${robots}">
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${esc(accent)}">
<meta property="og:site_name" content="${esc(site)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:type" content="${type || 'website'}">
${image ? `<meta property="og:image" content="${esc(image)}"><meta property="og:image:width" content="600"><meta property="og:image:height" content="600"><meta name="twitter:image" content="${esc(image)}">` : ''}
${audio ? `<meta property="og:audio" content="${esc(audio)}"><meta property="og:audio:type" content="audio/mpeg">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}">
<link rel="icon" href="/favicon.svg">
<style>:root{--acc:${/^#[0-9a-f]{3,8}$/i.test(accent) ? accent : '#8b5cf6'}}${CSS}</style></head><body>
<header class="top"><a class="brand" href="/" aria-label="${esc(site)}"><img src="/icon-192.png" alt="" width="26" height="26"><span>${esc(site)}</span></a><span class="grow"></span>${ctx.copyButton === false ? '' : `<button class="btn" id="copy" type="button">${ICON.link}<span class="lbl">Copy link</span></button>`}</header>
${body}
<footer><a href="${REPO_URL}" target="_blank" rel="noopener">Master Music Manager</a> · <a href="${AUTHOR_URL}" target="_blank" rel="noopener">by MrKoby07</a></footer>
${script ? `<script>${script}</script>` : ''}
</body></html>`;
}

function playerBar(base) {
  return `<div class="pbar" id="pbar" hidden role="region" aria-label="Player">
  <div class="pm"><img id="nc" alt="" width="54" height="54"><div><b id="nt"></b><small id="na"></small></div></div>
  <div class="pc">
    <div class="ctl">
      <button class="cb shuf" id="shuf2" type="button" aria-label="Shuffle">${ICON.shuffle}</button>
      <button class="cb prev" id="prev" type="button" aria-label="Previous">${ICON.prev}</button>
      <button class="cb big" id="pp" type="button" aria-label="Play or pause">${ICON.play}</button>
      <button class="cb" id="next" type="button" aria-label="Next">${ICON.next}</button>
      <button class="cb mob" id="volbtn" type="button" aria-label="Volume">${ICON.vol}</button>
    </div>
    <div class="sk" id="seekrow"><span id="tn">0:00</span><input id="seek" type="range" min="0" max="1000" value="0" aria-label="Position"><span id="td"></span></div>
    <span class="live" id="livetag" hidden><i></i> LIVE</span>
  </div>
  <div class="pv"><button class="cb" id="mute" type="button" aria-label="Mute">${ICON.vol}</button><input id="vol" type="range" min="0" max="100" value="25" aria-label="Volume"><span class="pct" id="pct">25%</span></div>
  <audio id="audio" preload="none"></audio>
  <template id="i-play">${ICON.play}</template><template id="i-pause">${ICON.pause}</template><template id="i-vol">${ICON.vol}</template><template id="i-mute">${ICON.mute}</template>
</div>`;
}

/** [{ name, href }] for the artist names of a song, as links to the artist page of this share. */
const artistLinks = (item, names, base, split) =>
  split(item.artist || '').map((n) => { const i = names.indexOf(n); return i >= 0 ? `<a href="${base}/artist/${i}">${esc(n)}</a>` : esc(n); }).join(', ');

function trackRow(item, n, base, names, split, { single = false } = {}) {
  const cover = item.cover ? `${base}/cover.jpg?n=${n}` : '/share-placeholder.svg';
  const radio = item.radio;
  return `<li class="track" data-n="${n}" data-cover="${esc(cover)}" ${radio ? `data-radio="${esc(item.streamUrl)}"` : ''}>
  <button class="pl" type="button" aria-label="Play ${esc(item.title)}"><span>${radio ? ICON.radio : n + 1}</span>${ICON.play}</button>
  <img class="th" src="${single ? `${base}/cover.jpg` : cover}" alt="" loading="lazy" width="44" height="44" data-fb>
  <div class="tt"><b>${esc(item.title)}</b>${radio ? '<small>Internet radio</small>' : `<small>${artistLinks(item, names, base, split)}${item.album && !single ? ` · ${esc(item.album)}` : ''}</small>`}</div>
  <span class="dur">${radio ? '' : fmt(item.duration)}</span>
  ${item.allowDownload ? `<a class="dlb" href="${base}/download/${n}" aria-label="Download ${esc(item.title)}" download>${ICON.dl}</a>` : '<span></span>'}
</li>`;
}

const KINDS = { track: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist', radio: 'Radio station', selection: 'Songs' };

/** The page of a share. `ctx`: { site, url, base, accent, names, split, allowDownload }. */
export function renderShare(ctx, s, ref) {
  const { base, names, split } = ctx;
  const title = s.name || ref.title || 'Shared music';
  const total = ref.items.reduce((a, i) => a + (i.duration || 0), 0);
  const kind = KINDS[s.kind] || 'Share';
  const single = ref.items.length === 1 && !ref.items[0].radio;
  const isPublic = s.visibility === 'public';
  const when = s.expires_at ? `available until ${new Date(s.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
  const facts = [ref.items.length > 1 ? `${ref.items.length} songs · ${fmt(total)}` : ref.items[0]?.duration ? fmt(ref.items[0].duration) : '', when].filter(Boolean).join(' · ');
  const desc = s.description || [kind, ref.subtitle, facts].filter(Boolean).join(' · ');
  const by = ['track', 'album', 'selection', 'artist'].includes(s.kind) && names.length ? names.slice(0, 6).map((n, i) => `<a href="${base}/artist/${i}">${esc(n)}</a>`).join(', ') + (names.length > 6 ? ' …' : '') : esc(ref.subtitle || '');
  const rows = ref.items.map((i, n) => trackRow({ ...i, allowDownload: Boolean(s.allow_download) }, n, base, names, split, { single })).join('');
  const body = `<div class="amb" style="background-image:url('${base}/cover.jpg')"></div>
<main class="wrap">
  <section class="hero">
    <img class="art${s.kind === 'artist' ? ' round' : ''}" src="${base}/cover.jpg" alt="" width="232" height="232" data-fb>
    <div class="info">
      <span class="kind">${esc(kind)}</span>
      <h1>${esc(title)}</h1>
      ${by ? `<p class="sub">${by}${s.kind === 'album' && ref.subtitle?.includes('·') ? ` <span style="color:var(--mut);font-weight:400">· ${esc(ref.subtitle.split('·').slice(1).join('·').trim())}</span>` : ''}</p>` : ''}
      ${facts ? `<p class="facts">${esc(facts)}</p>` : ''}
      ${s.description ? `<p class="desc">${esc(s.description)}</p>` : ''}
      <div class="actions">
        <button class="btn primary" id="play" type="button">${ICON.play}<span class="lbl">Play</span></button>
        ${ref.items.length > 1 ? `<button class="btn" id="shuffle" type="button">${ICON.shuffle}<span class="lbl">Shuffle</span></button>` : ''}
        ${s.allow_download ? `<a class="btn" href="${base}/download" download>${ICON.dl}<span>Download${ref.items.length > 1 ? ' all' : ''}</span></a>` : ''}
      </div>
    </div>
  </section>
  <ol class="tracks">${rows}</ol>
</main>
${playerBar(base)}`;
  return shell(ctx, {
    title,
    description: desc,
    image: isPublic ? `${base}/cover.jpg` : null,
    type: s.kind === 'track' ? 'music.song' : s.kind === 'album' ? 'music.album' : s.kind === 'playlist' ? 'music.playlist' : s.kind === 'radio' ? 'music.radio_station' : 'website',
    audio: isPublic && single ? `${base}/stream/0` : null,
    body,
    script: PLAYER_JS.replace('__BASE__', JSON.stringify(base)),
  });
}

/** The page of one artist of a share: who they are (what this site knows), their songs in this share, their albums on this site. */
export function renderArtist(ctx, s, ref, a) {
  const { base, names, split } = ctx;
  const rows = a.indices.map((n) => trackRow({ ...ref.items[n], allowDownload: Boolean(s.allow_download) }, n, base, names, split)).join('');
  const albums = a.albums.map((al, k) => `<div class="alb"><img src="${base}/art/${a.index}/${k}" alt="" loading="lazy" width="200" height="200" data-fb><b>${esc(al.name)}</b><small>${[al.year, al.count ? `${al.count} song${al.count === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</small></div>`).join('');
  const body = `<div class="amb" style="background-image:url('${base}/art/${a.index}/0')"></div>
<main class="wrap">
  <section class="hero">
    <img class="art round" src="${base}/art/${a.index}/0" alt="" width="232" height="232" data-fb>
    <div class="info">
      <span class="kind">Artist</span>
      <h1>${esc(a.name)}</h1>
      <p class="facts">${[a.albums.length ? `${a.albums.length} album${a.albums.length === 1 ? '' : 's'} on this site` : '', `${a.indices.length} song${a.indices.length === 1 ? '' : 's'} in this share`].filter(Boolean).join(' · ')}</p>
      ${a.bio ? `<p class="bio">${esc(a.bio)}</p>` : ''}
      <div class="actions"><button class="btn primary" id="play" type="button">${ICON.play}<span class="lbl">Play</span></button><a class="btn" href="${base}">${ICON.prev}<span>Back to the share</span></a></div>
    </div>
  </section>
  <div class="section">In this share</div>
  <ol class="tracks">${rows}</ol>
  ${albums ? `<div class="section">Albums</div><div class="albums">${albums}</div><p class="note">What this site has by ${esc(a.name)}. Only the songs in the share above can be played.</p>` : ''}
</main>
${playerBar(base)}`;
  return shell(ctx, { title: a.name, description: `${a.name}: ${a.indices.length} song${a.indices.length === 1 ? '' : 's'} in “${s.name || ref.title}”`, body, script: PLAYER_JS.replace('__BASE__', JSON.stringify(base)) });
}

/** A key to enter, or an error (not found, expired, private, too many tries). */
export function renderGate(ctx, a) {
  const msgs = { 404: ['Not found', 'This share does not exist (anymore).'], 410: ['Expired', 'This share has expired.'], 403: ['Private', 'Only its owner can open this share.'], 429: ['Slow down', 'Too many tries. Wait a few minutes.'] };
  if (a.error === 401) {
    return shell({ ...ctx, copyButton: false }, {
      title: 'Protected share',
      description: 'This share needs a key to open.',
      body: `<main class="wrap"><div class="gate"><div class="ic">${ICON.lock}</div><h1>This share is protected</h1><p>Enter the key you were given.</p>
<form method="post"><input name="k" type="password" autocomplete="off" placeholder="Key" aria-label="Key" required autofocus><button class="btn primary" type="submit">Open</button></form>${a.wrongKey ? '<p class="err">That key is not right.</p>' : ''}</div></main>`,
    });
  }
  const [t, d] = msgs[a.error] || ['Error', 'Something went wrong.'];
  return shell({ ...ctx, copyButton: false }, { title: t, description: d, body: `<main class="wrap"><div class="gate"><div class="ic">${ICON.lock}</div><h1>${t}</h1><p>${d}</p></div></main>` });
}
