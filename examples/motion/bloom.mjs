// Original animated clock face. All the markers rotate with a single
// vector layer. The flower itself is an independently editable 3D clip.
export function bloomScene() {
  const marks = Array.from({ length: 120 }, (_, n) =>
    `<path transform="rotate(${n * 3})" d="M0 -311V-${n % 10 === 0 ? 288 : n % 5 === 0 ? 297 : 306}" stroke-width="${n % 10 === 0 ? 2 : 1}"/>`).join('')
  const stars = Array.from({ length: 63 }, (_, i) => {
    const x = 486 + (i * 431) % 805, y = (i * i * 13 + i * 73 + 36) % 680
    return `<circle cx="${x}" cy="${y}" r="${1 + (i % 4) * .36}" opacity="${.17 + i % 5 * .084}"/>`
  }).join('')
  const rosette = Array.from({ length: 10 }, (_, n) =>
    `<ellipse rx="6" ry="18" cy="-12" transform="rotate(${n * 36})"/>`).join('')
  const orbit = Array.from({ length: 9 }, (_, n) =>
    `<ellipse rx="354" ry="319" transform="rotate(${n * 20})"/>`).join('')
  return `<style>section,svg{width:1280px;height:720px}text{font-family:"Noto Sans SC",sans-serif}</style>
  <section data-width="1280" data-height="720" data-duration="6"><svg viewBox="0 0 1280 720" fill="none">
  <defs>
    <radialGradient id="velvet" cx=".68" cy=".45" r=".68">
      <stop offset="0" stop-color="#196161"/><stop offset=".52" stop-color="#072f35"/>
      <stop offset="1" stop-color="#03151c"/>
    </radialGradient>
    <radialGradient id="recess">
      <stop offset="0" stop-color="#010c19"/><stop offset=".55" stop-color="#01141b" stop-opacity=".85"/>
      <stop offset="1" stop-color="#03141d" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" x2=".21" y1="0" y2="1">
      <stop offset="0" stop-color="#ffedbe"/><stop offset=".51" stop-color="#f1c787"/>
      <stop offset="1" stop-color="#c89152"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#velvet)"/>
  <g fill="#fad79b" class="dust">${stars}</g>
  <g transform="translate(858 360)">
    <g stroke="#e3c079" stroke-width=".8" opacity=".22" class="orbit">${orbit}</g>
    <circle r="321" stroke="#bc9359" opacity=".69"/>
    <g class="marks" stroke="#f7cb84" opacity=".84">${marks}</g>
    <circle r="285" stroke="#dbb479" opacity=".44" stroke-width=".8"/>
    <circle r="283" fill="url(#recess)"/>
    <g class="hand" fill="#fce3aa"><circle r="322" opacity="0"/>
      <path d="M0 -344L7 -321L0 -306L-7 -321Z"/><circle cy="321" r="5"/>
    </g>
  </g>
  <g class="signature">
    <g transform="translate(261 141)" stroke="#dfc492" stroke-width="1.2">${rosette}</g>
    <path d="M134 141H210M312 141H388" stroke="#ad905c"/>
  </g>
  <text class="name" fill="url(#gold)" x="261" y="361" font-size="174" letter-spacing="7"
    font-weight="400" text-anchor="middle" data-editable="title">花时</text>
  <text class="name" x="276" y="449" font-size="42" letter-spacing="25" fill="#ffebbc"
    text-anchor="middle" style="font-family:Georgia,serif" data-editable="subtitle">FLORA</text>
  <g class="inscription">
    <path class="rule" d="M113 539H410" stroke="#ccaa6b" opacity=".58"/>
    <text x="267" y="599" font-size="19" letter-spacing="10" text-anchor="middle" fill="#dfc392"
      data-editable="series">机械花钟</text>
    <path d="M133 589l5 -5 5 5 -5 5zM381 589l5 -5 5 5 -5 5z" fill="#f7d392"/>
  </g>
  </svg></section>
  <script type="text/plain">
    const t=gsap.timeline({paused:true,defaults:{ease:"sine.inOut"}})
    t.fromTo(".marks",{rotation:-30,opacity:.03},{rotation:0,opacity:.84,duration:3.4,ease:"power2.out"},.03)
     .fromTo(".orbit",{rotation:14,opacity:.03},{rotation:-12,opacity:.21,duration:5.8},0)
     .fromTo(".hand",{rotation:-94},{rotation:0,duration:5.45},0)
     .fromTo(".dust",{opacity:0,y:21},{opacity:.88,y:-18,duration:4.7},.5)
     .fromTo(".signature",{opacity:0,scale:.85},{opacity:1,scale:1,duration:1.4},.15)
     .fromTo(".name",{opacity:0,y:25},{opacity:1,y:0,duration:1.64,stagger:.4},.5)
     .fromTo(".inscription",{y:12,opacity:0},{y:0,opacity:1,duration:1.3},1.65)
     .fromTo(".rule",{scaleX:0},{scaleX:1,duration:1.3},1.65)
  </script>`
}
