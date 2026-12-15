// Shared by the dev adapter and the installed, proposal-only MCP server.
// The task comes from the user's workbench, never from an agent tool.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const dialBrief = '调频旋钮晚 12 帧停下，保留其他图层和片尾。'
const result = (response) => {
  assert.ok(!response.isError, response.content?.[0]?.text)
  return JSON.parse(response.content[0].text)
}

export async function submitDial(tool, match, proposal, frames, file) {
  assert.ok(match.tools.drawai_assignments && match.tools.drawai_assignment)
  const { tasks } = result(await tool('assignments', {}))
  assert.equal(tasks.length, 1)
  const [task] = tasks
  assert.equal(task.clipId, 'radio-1')
  assert.equal(task.status, 'open')
  assert.equal(task.brief, dialBrief)
  const take = { taskAction: 'claim', requestId: 'claim-radio', assignmentId: task.id }
  const { claimId } = result(await tool('assignment', take))
  assert.ok(claimId)
  const retry = result(await tool('assignment', take))
  assert.equal(retry.replayed, true)
  assert.equal(retry.claimId, claimId)
  const submit = { ...proposal, claimId, assignmentId: task.id }
  const { candidate } = result(await tool('propose', submit))
  assert.equal(candidate.assignmentId, task.id)
  assert.equal(result(await tool('propose', submit)).candidate.id, candidate.id)
  const review = await tool('frame', { baseRevision: proposal.baseRevision, frames, compare: true, candidateId: candidate.id })
  const sheet = result(review)
  assert.equal(review.content[1]?.mimeType, 'image/png')
  const png = Buffer.from(review.content[1].data, 'base64')
  assert.equal(sheet.sha256, createHash('sha256').update(png).digest('hex'))
  assert.deepEqual(sheet.frames.map((v) => v.frame), frames)
  assert.ok(sheet.frames.some((v) => v.pixels.meanRgbDelta > 0))
  assert.ok(sheet.frames.every((v) => v.beforeSha256 && v.sha256))
  if (process.argv.includes('--capture')) writeFileSync(resolve('.tmp', file + '.png'), png)
  console.log('PASS Codex 从授权连接认领任务、幂等提交一个候选、回传四帧前后对照与 SHA-256', frames.join(', '))
  return candidate.id
}
