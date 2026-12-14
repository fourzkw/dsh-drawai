/* 由 tools/build.mjs 生成 —— 请勿直接编辑；改 src/ 下的源文件。 */
// DSH keeps its own extension lifecycle and tool validation. The same commands
// can be hosted locally without loading the DSH SDK or opening a DSH session.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createDrawAiHost } from './drawai-host.js'

export { clearRichTextOverrides, SAVE_PATH, DIAGNOSTICS_PATH, SAVE_HEADER } from './drawai-host.js'
export const name = 'drawai'
export const inject = ['tools', 'fs', 'sessions', 'sandboxPolicy', 'webServer']

export function apply(ctx, config = {}) {
  return createDrawAiHost(ctx, config, { defineTool, sourceKind: 'plugin:' + name })
}
