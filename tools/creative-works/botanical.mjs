// Botanical plate constructed from diverging fan veins. The two lobes,
// irregular incisions and petiole share a single coordinate system.
import { picture, rng } from './materials.mjs'

export function ginkgo(seed = 740) {
  const random = rng(seed)
  const defs = `<defs>
    <radialGradient id="wash" cx="46%" cy="88%" r="82%">
      <stop stop-color="#0a1d53"/><stop offset=".4" stop-color="#142d85"/>
      <stop offset=".84" stop-color="#1851bd"/><stop offset="1" stop-color="#759ce3"/>
    </radialGradient>
    <linearGradient id="limb" x1="0" x2="1">
      <stop stop-color="#153083"/><stop offset=".43" stop-color="#365ab6"/>
      <stop offset=".84" stop-color="#07226c"/><stop offset="1" stop-color="#5979cf"/>
    </linearGradient>
  </defs>`
  const coord = (a, dis, n) => {
    const x = 770 + dis * Math.sin(a) + 22*Math.sin(a*4 + dis*.003)*n
    const y = 837 - dis * Math.cos(a) + 30*Math.sin(a*3 + .34)*n
    return x.toFixed(1) + ' ' + y.toFixed(1)
  }
  const outline = [], veins = []
  const count = 930, gaps = [[-.07,.036,.37],[-.881,.018,.102],[.827,.029,.065],[.568,.037,.055],[-1.225,.01,.1],[1.19,.014,.115]]
  for (let i = 0; i <= count; i++) {
    const a = -1.48 + i/count*2.957
    let r = 755 - 105*a*a + 45*Math.sin(a*5.86) + 21*Math.cos(a*17) + 7*Math.sin(a*47)
    r += 7*Math.cos(a*110) + 4*Math.sin(a*204) + random()*9
    for (const [pos,w,amount] of gaps) r *= 1 - Math.max(0,1-Math.abs(a-pos)/w)*amount
    const curve = [coord(a*.72,r*.13,.08),coord(a*1.09,r*.66,.58),coord(a,r,1)]
    const shade = Math.sin(a*39) + Math.sin(18*a+4)*.63 + Math.cos(a*108)*.42
    const color = shade > 0 ? '#c2ddff' : '#030e4a'
    const alpha = (.14 + random()*.21 + Math.abs(shade)*.1).toFixed(2)
    veins.push(`<path d="M770 837C${curve.join(' ')}" opacity="${alpha}" fill="none" stroke="${color}" stroke-width="${(.56+random()*1.32).toFixed(1)}"/>`)
    outline.push(curve[2])
  }
  const path = 'M770 837Q540 705 ' + outline.join('L') + 'Q975 717 770 837Z'
  const fibers = []
  for(let i=0;i<11000;i++){
    const x=110+Math.round(random()*1270), y=32+Math.round(random()*800)
    fibers.push(`<circle cx="${x}" cy="${y}" r="${(.25+random()*1.45).toFixed(2)}" fill="${i%3 ? '#cfe2f7':'#001c44'}" opacity=".32"/>`)
  }
  return picture(1540, 1300, defs +
    `<path d="M758 819C784 902 827 1012 954 1162Q1043 1257 1108 1296L1118 1293Q1028 1222 955 1145C842 1012 796 872 784 817Z" fill="url(#limb)"/>
    <path d="${path}" fill="url(#wash)"/><clipPath id="c"><path d="${path}"/></clipPath>
    <g clip-path="url(#c)">${veins.join('')}${fibers.join('')}</g>`)
}
