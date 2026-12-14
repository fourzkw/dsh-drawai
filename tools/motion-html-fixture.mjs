export const movingScene = `
  <style>
    .box{position:absolute;left:20px;top:100px;width:40px;height:40px;background:var(--accent);animation:travel 2s linear both}
    @keyframes travel{from{transform:translateX(0px)}to{transform:translateX(384px)}}
    .pip{position:absolute;top:200px;left:20px;background:#f26932;width:24px;height:24px;animation:travel 2s linear both}
    h1{position:absolute;left:20px;top:12px;margin:0;font-size:36px}
  </style>
  <section data-composition-id="card" data-width="480" data-height="270" data-duration="2">
    <h1 data-editable="title">第一章</h1>
    <div class="box"></div>
    <div data-start=".25"><div class="pip" data-start=".25" data-duration=".5"></div></div>
  </section>`
