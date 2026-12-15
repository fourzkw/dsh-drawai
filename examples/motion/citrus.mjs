// Graphic background for the original YUZU textured product shot.
export function citrusScene() {
  const dots = [[636, 176, 13], [577, 245, 6], [684, 295, 21], [813, 597, 11],
    [1191, 220, 22], [1139, 365, 9], [1177, 401, 13], [1063, 565, 5], [742, 444, 7],
    [1022, 177, 14], [1101, 493, 19], [718, 659, 8]]
  const bubbles = dots.map(([x, y, r]) =>
    `<circle class="bubble" cx="${x}" cy="${y}" r="${r}" stroke="#fffadf" stroke-width="${r > 10 ? 3 : 2}"/>`).join('')
  const fruit = (x, y, size) => {
    const slices = Array.from({ length: 10 }, (_, i) =>
      `<path transform="rotate(${i * 36})" d="M-3 -19L-30 -105Q0 -115 30 -105L3 -19Q0 -15 -3 -19" />`).join('')
    return `<g transform="translate(${x} ${y}) scale(${size})">
      <g class="slice" fill="#ff711b">
        <circle r="143" fill="#ff6018"/><circle r="125" fill="#fff8cb"/>${slices}
      </g>
    </g>`
  }
  return `<style>section,svg{width:1280px;height:720px}text{font-family:"Noto Sans SC",sans-serif}</style>
   <section data-width="1280" data-height="720" data-duration="5"><svg viewBox="0 0 1280 720" fill="none">
     <defs>
      <linearGradient id="juice" x1="0" x2="1" y1=".7" y2="0">
       <stop offset="0" stop-color="#ffcb27"/><stop offset="1" stop-color="#ffe940"/>
      </linearGradient>
      <radialGradient id="shade"><stop offset="0" stop-color="#984015" stop-opacity=".35"/>
       <stop offset="1" stop-color="#984015" stop-opacity="0"/></radialGradient>
     </defs>
     <rect width="1280" height="720" fill="url(#juice)"/>
     <circle cx="955" cy="359" r="312" fill="#ff641e" class="burst"/>
     <ellipse class="shadow" cx="894" cy="654" rx="212" ry="28" fill="url(#shade)"/>
     <g class="fruit">${fruit(1190, 602, .84)}${fruit(661, 132, .45)}</g>
     <g class="leaves" fill="#00935e">
       <path d="M1110 518Q1058 411 1239 350Q1203 480 1110 518"/>
       <path d="M1095 539Q1028 500 1044 421Q1114 457 1095 539"/>
       <path d="M710 145Q721 82 822 103Q763 161 710 145"/>
     </g>
     ${bubbles}
     <g fill="#00493d">
       <g class="brand">
         <path d="M88 90A29 29 0 0 0 146 90Z"/>
         <path d="M114 82Q80 83 79 58Q110 59 114 82M119 82Q145 80 152 52Q120 54 119 82"/>
         <text x="172" y="102" font-size="31" font-weight="900" letter-spacing="2">YUZU</text>
       </g>
       <g transform="rotate(-6 264 354)">
         <text class="copy" x="77" y="333" font-size="132" font-weight="900" data-editable="title">一口柚</text>
         <text class="copy" x="77" y="494" font-size="132" font-weight="900" data-editable="subtitle">气泡起</text>
         <path class="spark" fill="#ff5b17" d="M496 244L498 164L541 176ZM509 256L588 202L602 244ZM513 270L579 281L564 311Z"/>
       </g>
       <g class="footer">
         <text x="91" y="635" font-weight="700" font-size="22" data-editable="type">柚子气泡水</text>
         <path stroke="#00493d" stroke-width="2" d="M228 627H336"/>
         <text x="361" y="635" font-size="19" font-weight="600" letter-spacing="3">330 ML</text>
       </g>
     </g>
   </svg></section>
   <script type="text/plain">
    const t=gsap.timeline({paused:true,defaults:{ease:"power3.out"}})
    t.fromTo(".burst",{scale:.7},{scale:1,duration:1.14},0)
     .fromTo(".brand",{opacity:0,y:18},{opacity:1,y:0,duration:.65},.1)
     .fromTo(".copy",{x:-90,opacity:0},{x:0,opacity:1,duration:.68,stagger:.14},.25)
     .fromTo(".spark",{scale:0},{scale:1,duration:.55,ease:"back.out(2.3)"},.64)
     .fromTo(".fruit",{y:188,opacity:0},{y:0,opacity:1,duration:.95},.45)
     .fromTo(".leaves",{y:100,opacity:0},{y:0,opacity:1,duration:.85},.65)
     .fromTo(".slice",{rotation:-38},{rotation:36,duration:5,ease:"sine.inOut"},0)
     .fromTo(".shadow",{opacity:0,scaleX:.5},{opacity:1,scaleX:1,duration:.6},.33)
     .fromTo(".footer",{opacity:0,y:22},{opacity:1,y:0,duration:.72},1)
     .fromTo(".bubble",{y:123,opacity:0},{y:-100,opacity:1,duration:1.55,repeat:1,stagger:.079,yoyo:true,ease:"sine.inOut"},.04)
   </script>`
}
