import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import {
  confirmationDedupKey,
  decideLocationConfirmation,
  decideReturnForVerification,
  isClosed,
} from '@/domain/review'
import {
  enrichAffiliation,
  findReplacementCandidates,
  indexAffiliationsByPole,
  queryPoleAffiliations,
  type AffiliationCandidate,
} from '@/domain/affiliation'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  // 位置复核待办有专门的工作流（失效拦截、交回、幂等确认），不能走通用状态流转绕过规则。
  if (key === 'review' && ['交回查证', '确认位置'].includes(action)) {
    return { ok: false, message: '位置复核待办请在「位置复核待办」工作台办理，以保证归属有效性与确认幂等' }
  }
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}

// ============================================================
// 杆塔归属检索（按塔号索引，替代杆塔×区段笛卡尔积全量渲染）
// ============================================================

/** 按塔号筛选归属，返回该塔的有效/失效候选区段与标桩。 */
export function lookupPoleAffiliations(poleId: string) {
  return queryPoleAffiliations(poleId, listRows('affiliation'), listRows('segment'))
}

/** 标识标记工作台与归属面板共用同一索引，保证两端指向的塔、区段、桩一致。 */
export function lookupMarkersForPole(poleId: string): EntryRow[] {
  const result = lookupPoleAffiliations(poleId)
  const markerIds = new Set(result.candidates.map((candidate) => candidate.markerId).filter(Boolean))
  return listRows('posted').filter((row) => markerIds.has(String(row['标桩编号'] ?? '')))
}

// ============================================================
// 位置复核待办工作流
// ============================================================

export interface CreateReviewTodoInput {
  poleId: string
  segmentId: string
  markerId: string
  registrar?: string
  inspector?: string
  note?: string
}

function nowText(): string {
  return new Date().toISOString()
}

/**
 * 从归属面板或标识标记工作台生成位置复核待办。
 * 同一塔/区段/桩存在未完成待办时不重复生成。
 */
export function createReviewTodo(input: CreateReviewTodoInput): ActionResult & { todoId?: number } {
  const poleId = input.poleId.trim()
  const segmentId = input.segmentId.trim()
  const markerId = input.markerId.trim()
  if (!poleId || !segmentId || !markerId) {
    return { ok: false, message: '生成位置复核待办需要完整的杆塔编号、区段编号与标桩编号' }
  }
  const rows = listRows('review')
  const duplicate = rows.find(
    (row) =>
      !isClosed(row) &&
      String(row['杆塔编号']) === poleId &&
      String(row['区段编号']) === segmentId &&
      String(row['标桩编号']) === markerId,
  )
  if (duplicate) {
    return { ok: false, message: `已存在未完成待办 ${duplicate['待办编号']}，不重复生成`, todoId: Number(duplicate.id) }
  }
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const todoNo = `REVW-${String(id).padStart(3, '0')}`
  const entry: EntryRow = {
    id,
    待办编号: todoNo,
    杆塔编号: poleId,
    区段编号: segmentId,
    标桩编号: markerId,
    现场测量: '',
    登记人: input.registrar?.trim() || '',
    核查员: input.inspector?.trim() || '',
    结论: '',
    替代来源记录: '',
    登记编号: todoNo,
    负责人: input.inspector?.trim() || '',
    生效版本: 'v1',
    附注: input.note?.trim() || '',
    status: '待复核',
    pending: true,
    abnormal: false,
  }
  saveRows('review', [...rows, entry])
  return { ok: true, message: `已生成位置复核待办 ${todoNo}`, todoId: id }
}

/** 保存核查员录入的现场测量；待办完成后测量被封存，不允许再改。 */
export function saveReviewMeasurement(id: number, measurement: string): ActionResult {
  const rows = listRows('review')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的位置复核待办` }
  const current = rows[index]
  if (isClosed(current)) {
    return { ok: false, message: `待办${current['待办编号']}已完成，现场测量已封存，不能再修改` }
  }
  const next = [...rows]
  next[index] = { ...current, 现场测量: measurement }
  saveRows('review', next)
  return { ok: true, message: '现场测量已暂存，交回或刷新后仍可查看' }
}

/** 交回原登记人重新查证：状态转「待查证」，现场测量原样保留。 */
export function returnReviewForVerification(id: number, reason = ''): ActionResult {
  const rows = listRows('review')
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${id} 的位置复核待办` }
  const decision = decideReturnForVerification(rows[index])
  if (!decision.ok) return decision
  const current = rows[index]
  const next = [...rows]
  next[index] = {
    ...current,
    status: '待查证',
    pending: true,
    负责人: String(current['登记人'] ?? current['负责人'] ?? ''),
    附注: [String(current['附注'] ?? ''), reason ? `交回原因：${reason}` : ''].filter(Boolean).join('；'),
    // 现场测量、塔/区段/桩字段一律不动，原登记人打开就能看到核查员已录入的内容。
  }
  saveRows('review', next)
  return { ok: true, message: `待办${current['待办编号']}已交回原登记人 ${current['登记人'] || ''} 重新查证` }
}

export interface ReviewBoardItem {
  todo: EntryRow
  candidates: AffiliationCandidate[]
  validCandidates: AffiliationCandidate[]
  /** 待办当前指向的候选（按待办上的区段/桩匹配），可能已失效。 */
  currentCandidate?: AffiliationCandidate
  /** 原归属失效后系统补入的替代有效候选。 */
  replacementCandidates: AffiliationCandidate[]
}

/** 待办工作台数据：每笔待办附实时归属候选、失效原因与替代候选。 */
export function loadReviewBoard(): ReviewBoardItem[] {
  const affiliationRows = listRows('affiliation')
  const segmentRows = listRows('segment')
  const segmentByNo = new Map(segmentRows.map((row) => [String(row['区段编号'] ?? ''), row]))
  return listRows('review').map((todo) => {
    const poleId = String(todo['杆塔编号'] ?? '')
    const result = queryPoleAffiliations(poleId, affiliationRows, segmentRows)
    const currentCandidate = result.candidates.find(
      (candidate) =>
        candidate.segmentId === String(todo['区段编号'] ?? '') &&
        candidate.markerId === String(todo['标桩编号'] ?? ''),
    )
    const replacementCandidates = findReplacementCandidates(
      poleId,
      Number(currentCandidate?.affiliationRow.id ?? -1),
      affiliationRows,
      segmentRows,
    )
    return {
      todo,
      candidates: result.candidates,
      validCandidates: result.validCandidates,
      currentCandidate,
      replacementCandidates,
    }
  })
}

export interface ConfirmReviewInput {
  id: number
  poleId: string
  segmentId: string
  markerId: string
  conclusion?: string
}

/**
 * 确认位置：
 * - 重新读盘取最新状态，两人同时提交时第二笔会命中「已完成」幂等闸门，只生效一次；
 * - 已失效归属（归属撤回或区段撤回）直接拦截，不能支撑新确认；
 * - 采用替代候选时记录补入它的归属登记编号，可追溯。
 */
export function confirmReviewLocation(input: ConfirmReviewInput): ActionResult {
  const rows = listRows('review')
  const index = rows.findIndex((row) => Number(row.id) === input.id)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${input.id} 的位置复核待办` }
  const todo = rows[index]

  const affiliationRows = listRows('affiliation')
  const segmentRows = listRows('segment')
  const segmentByNo = new Map(segmentRows.map((row) => [String(row['区段编号'] ?? ''), row]))
  const poleIndex = indexAffiliationsByPole(affiliationRows)
  const adopted = (poleIndex.get(input.poleId.trim()) ?? [])
    .map((row) => enrichAffiliation(row, segmentByNo))
    .find(
      (candidate) =>
        candidate.segmentId === input.segmentId.trim() && candidate.markerId === input.markerId.trim(),
    )

  const decision = decideLocationConfirmation({
    row: todo,
    poleId: input.poleId,
    segmentId: input.segmentId,
    markerId: input.markerId,
    candidateValid: !!adopted?.valid,
    invalidReason: adopted?.invalidReason,
  })
  if (!decision.ok) return decision

  // 幂等键：同一待办的确认只允许落盘一次（重复/并发提交在此收敛）。
  const dedup = confirmationDedupKey(todo)
  const alreadyConfirmed = allRows()['review']?.some(
    (row) => Number(row.id) === Number(todo.id) && row.status === '已完成',
  )
  if (alreadyConfirmed) {
    return { ok: false, message: `待办${todo['待办编号']}的位置确认已生效，重复提交只生效一次` }
  }

  const sourceRecord = adopted ? String(adopted.affiliationRow['登记编号'] ?? adopted.affiliationRow.id) : ''
  const changedTarget =
    input.segmentId.trim() !== String(todo['区段编号'] ?? '') ||
    input.markerId.trim() !== String(todo['标桩编号'] ?? '')
  const next = [...rows]
  next[index] = {
    ...todo,
    status: '已完成',
    pending: false,
    杆塔编号: input.poleId.trim(),
    区段编号: input.segmentId.trim(),
    标桩编号: input.markerId.trim(),
    结论: input.conclusion?.trim() || (changedTarget ? '按现场测量改采用替代归属' : '现场测量与现有归属相符，维持归属'),
    替代来源记录: changedTarget ? sourceRecord : String(todo['替代来源记录'] ?? sourceRecord),
    附注: [
      String(todo['附注'] ?? ''),
      `确认依据：${sourceRecord}（${dedup} @ ${nowText()}）`,
    ].filter(Boolean).join('；'),
  }
  saveRows('review', next)
  return {
    ok: true,
    message: `待办${todo['待办编号']}已确认：塔 ${input.poleId} / 区段 ${input.segmentId} / 桩 ${input.markerId}`,
  }
}

export interface ReplacementTrace {
  todo: EntryRow
  sourceAffiliation?: EntryRow
  sourceRecordNo: string
  segmentId: string
  markerId: string
}

/** 查替代区段是根据哪笔归属登记补入的。 */
export function traceReplacementSource(id: number): ReplacementTrace | ActionResult {
  const todo = listRows('review').find((row) => Number(row.id) === id)
  if (!todo) return { ok: false, message: `没有找到编号为 ${id} 的位置复核待办` }
  const recordNo = String(todo['替代来源记录'] ?? '')
  const sourceAffiliation = listRows('affiliation').find(
    (row) => String(row['登记编号'] ?? '') === recordNo || String(row.id) === recordNo,
  )
  return {
    todo,
    sourceAffiliation,
    sourceRecordNo: recordNo,
    segmentId: sourceAffiliation ? String(sourceAffiliation['区段编号'] ?? '') : String(todo['区段编号'] ?? ''),
    markerId: sourceAffiliation ? String(sourceAffiliation['标桩编号'] ?? '') : String(todo['标桩编号'] ?? ''),
  }
}

/** 路由/工作台用：按待办取出三端（归属面板、标识工作台、待办）共用的塔/区段/桩。 */
export function reviewTarget(id: number): { poleId: string; segmentId: string; markerId: string } | undefined {
  const todo = listRows('review').find((row) => Number(row.id) === id)
  if (!todo) return undefined
  return {
    poleId: String(todo['杆塔编号'] ?? ''),
    segmentId: String(todo['区段编号'] ?? ''),
    markerId: String(todo['标桩编号'] ?? ''),
  }
}
