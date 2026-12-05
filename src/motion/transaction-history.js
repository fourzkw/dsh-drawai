// 持久事务历史：只记录经过统一提交器的编辑，用于跨会话撤销/重做。
//
// 历史不是工程事实来源；timeline.json 仍是唯一权威。每条事务保存前后快照，
// 但只在 revision 仍与当前工程吻合时允许回退，避免撤销覆盖人工或 AI 的新修改。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseProjectJson } from './json.js'
import { compactTimelineSnapshot } from './operation-loop.js'

const HISTORY_VERSION = 1
const MAX_TRANSACTIONS = 40

export function historyFile(dir) {
  return join(dir, '.out', 'history', 'transactions.json')
}

function emptyHistory() {
  return { version: HISTORY_VERSION, transactions: [] }
}

export function readTransactionHistory(dir) {
  const file = historyFile(dir)
  if (!existsSync(file)) return emptyHistory()
  try {
    const raw = parseProjectJson(readFileSync(file, 'utf8'))
    return {
      version: HISTORY_VERSION,
      transactions: Array.isArray(raw?.transactions)
        ? raw.transactions.filter((entry) => entry && typeof entry.id === 'string').slice(-MAX_TRANSACTIONS)
        : [],
    }
  } catch {
    return emptyHistory()
  }
}

function writeTransactionHistory(dir, history) {
  const file = historyFile(dir)
  mkdirSync(dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify({
      version: HISTORY_VERSION,
      transactions: history.transactions.slice(-MAX_TRANSACTIONS),
    }, null, 2) + '\n', 'utf8')
    renameSync(temp, file)
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { force: true })
    throw error
  }
}

export function appendTransaction(dir, entry) {
  const history = readTransactionHistory(dir)
  const transaction = {
    id: entry.id || 'tx-' + randomUUID(),
    at: entry.at || new Date().toISOString(),
    kind: entry.kind || 'edit',
    description: String(entry.description || ''),
    baseRevision: String(entry.baseRevision || ''),
    revision: String(entry.revision || ''),
    operations: Array.isArray(entry.operations) ? structuredClone(entry.operations) : [],
    applied: Array.isArray(entry.applied) ? structuredClone(entry.applied) : [],
    affected: entry.affected ? structuredClone(entry.affected) : null,
    before: compactTimelineSnapshot(entry.before),
    after: compactTimelineSnapshot(entry.after),
    ...(entry.undoneAt ? { undoneAt: entry.undoneAt, undoneRevision: entry.undoneRevision || '' } : {}),
  }
  history.transactions.push(transaction)
  writeTransactionHistory(dir, history)
  return transaction
}

export function transactionHistoryView(dir, options = {}) {
  const limit = Math.max(1, Math.min(100, Math.round(Number(options.limit) || 20)))
  return readTransactionHistory(dir).transactions
    .slice()
    .reverse()
    .slice(0, limit)
    .map((entry) => ({
      id: entry.id,
      at: entry.at,
      kind: entry.kind,
      description: entry.description,
      baseRevision: entry.baseRevision,
      revision: entry.revision,
      applied: entry.applied,
      affected: entry.affected,
      undoneAt: entry.undoneAt || null,
      undoneRevision: entry.undoneRevision || null,
    }))
}

/** 读取一笔事务的完整记录（含前后快照）；仅供撤销/重做在项目锁内使用。 */
export function transactionById(dir, transactionId) {
  return readTransactionHistory(dir).transactions.find((entry) => entry.id === transactionId) || null
}

function matchingUndo(history, currentRevision) {
  return history.transactions.slice().reverse().find((entry) =>
    !entry.undoneAt && entry.revision === currentRevision)
}

function matchingRedo(history, currentRevision) {
  return history.transactions.slice().reverse().find((entry) =>
    entry.undoneAt && entry.baseRevision === currentRevision && entry.undoneRevision === currentRevision)
}

/** 读取可撤销/可重做候选，不修改历史。调用方仍需在提交锁内校验当前 revision。 */
export function undoRedoCandidates(dir, currentRevision) {
  const history = readTransactionHistory(dir)
  return {
    undo: matchingUndo(history, currentRevision) || null,
    redo: matchingRedo(history, currentRevision) || null,
  }
}

export function markTransactionUndone(dir, transactionId, undoneRevision, options = {}) {
  const history = readTransactionHistory(dir)
  const entry = history.transactions.find((item) => item.id === transactionId)
  if (!entry) throw new Error('找不到事务：' + transactionId)
  if (entry.undoneAt && options.redo !== true) throw new Error('事务已经撤销：' + transactionId)
  if (Math.abs(history.transactions.indexOf(entry) - (history.transactions.length - 1)) > 0) {
    const laterActive = history.transactions
      .slice(history.transactions.indexOf(entry) + 1)
      .some((item) => !item.undoneAt)
    if (laterActive) throw new Error('只能撤销最新一笔事务：' + transactionId)
  }
  if (options.redo === true) {
    delete entry.undoneAt
    delete entry.undoneRevision
  } else {
    entry.undoneAt = new Date().toISOString()
    entry.undoneRevision = String(undoneRevision || '')
  }
  writeTransactionHistory(dir, history)
  return entry
}

