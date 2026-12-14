// Separate, lazy browser entry. Only DrawAI's generated MP4 proxies pass
// through this path. Original video and live sound stay on HTMLVideoElement.
import { Input, UrlSource, MP4, VideoSampleSink } from 'mediabunny'

function openProxy(url) {
  const input = new Input({
    formats: [MP4],
    source: new UrlSource(url, { parallelism: 1, maxCacheSize: 4 * 1024 * 1024, getRetryDelay: () => null }),
  })
  let sink
  let surface
  return {
    async read(seconds) {
      if (!sink) {
        const track = await input.getPrimaryVideoTrack()
        if (!track || !await track.canDecode()) throw Error('浏览器未启用代理视频解码')
        sink = new VideoSampleSink(track)
      }
      const sample = await sink.getSample(seconds)
      if (!sample) throw Error('此时间没有代理帧')
      try {
        const width = sample.displayWidth, height = sample.displayHeight
        if (!width || !height || width > 960 || height > 540) throw Error('代理帧尺寸无效')
        if (surface?.width !== width || surface?.height !== height) surface = new OffscreenCanvas(width, height)
        sample.draw(surface.getContext('2d', { alpha: false }), 0, 0, width, height)
        // Cache an immutable copy, never pin the decoder's output buffers.
        return surface.transferToImageBitmap()
      } finally { sample.close() }
    },
    dispose() {
      input.dispose()
      surface = sink = null
    },
  }
}

window.__DRAWAI_OPEN_PROXY__ = openProxy
