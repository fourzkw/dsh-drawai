export const movingScene = `
  <style>
    .box{position:absolute;left:20px;top:100px;width:40px;height:40px;background:var(--accent);animation:travel 2s linear both}
    @keyframes travel{from{transform:translateX(0px)}to{transform:translateX(384px)}}
    .pip{position:absolute;top:200px;left:20px;background:#f26932;width:24px;height:24px;animation:travel 2s linear both}
    h1{position:absolute;left:20px;top:12px;margin:0;font-size:36px}
  </style>
  <section data-composition-id="card" data-width="480" data-height="270" data-duration="2">
    <h1 data-editable="title">第一章</h1>
    <div class="box" data-layer="product" data-label="产品"></div>
    <div style="position:absolute;top:8px;right:8px" data-editable="price" data-label="价格">200</div>
    <div style="position:absolute;top:32px;right:8px" data-editable="城市">杭州</div>
    <div data-start=".25"><div class="pip" data-start=".25" data-duration=".5"></div></div>
  </section>`

export const notationScene = movingScene.replace('animation:travel 2s linear both', '') + `
  <script src="./gsap.min.js"></script>
  <script>
    const tl = gsap.timeline({paused:true,defaults:{ease:'none',force3D:false}})
    tl.set('.box', {x:0}, 0).to('.box', {x:192, duration:1})
      .fromTo('.box',{x:192},{x:384, duration:1})
    window.__timelines = window.__timelines || {}
    window.__timelines['card'] = tl
  </script>`
