/**
 * 杆塔归属（affiliation）领域
 *
 * 归属记录是「杆塔 → 区段 + 标桩」的登记事实来源，跨模块面板与位置复核待办都从这里取数，
 * 不再渲染杆塔 × 区段的笛卡尔积。
 */
import type { EntryRow } from '@/data/types'

export const MODULE = 'affiliation'
export const ENTITY = '杆塔归属'
export const NAME = '杆塔归属'
export const OPERATION_TERM = '登记归属'
export const FIELDS = ['杆塔编号', '区段编号', '标桩编号', '登记编号', '负责人', '生效版本', '附注']
export const REQUIRED_FIELDS = ['杆塔编号', '区段编号', '标桩编号']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  登记归属: '已确认',
  提交确认: '待确认',
  撤回记录: '已撤回',
}

/** 仍可支撑业务确认的归属状态：已撤回/作废类状态一律视为失效。 */
export const ACTIVE_AFFILIATION_STATUSES = ['草稿', '待确认', '已确认']

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 归属记录是否仍有效（未被撤回/作废）。 */
export function isAffiliationActive(row: EntryRow): boolean {
  return ACTIVE_AFFILIATION_STATUSES.includes(String(row.status ?? ''))
}

/** 归属记录指向的区段在区段模块里是否仍有效。 */
export function isSegmentStillActive(segmentRow: EntryRow | undefined): boolean {
  if (!segmentRow) return false
  return String(segmentRow.status) !== '已撤回'
}

/**
 * 按杆塔编号建立归属索引，检索单塔归属是 O(1) Map 查找，
 * 替代原先对 杆塔×区段 全量笛卡尔积逐条过滤的方式。
 */
export function indexAffiliationsByPole(rows: EntryRow[]): Map<string, EntryRow[]> {
  const index = new Map<string, EntryRow[]>()
  for (const row of rows) {
    const poleId = String(row['杆塔编号'] ?? '').trim()
    if (!poleId) continue
    const bucket = index.get(poleId)
    if (bucket) bucket.push(row)
    else index.set(poleId, [row])
  }
  return index
}

export interface AffiliationCandidate {
  affiliationRow: EntryRow
  poleId: string
  segmentId: string
  markerId: string
  affiliationActive: boolean
  segmentActive: boolean
  /** 归属记录自身或其区段任一失效，候选就不能再支撑位置确认。 */
  valid: boolean
  invalidReason: string
}

/** 把一条归属登记补全成可展示的候选（含区段/标桩实时状态）。 */
export function enrichAffiliation(
  row: EntryRow,
  segmentByNo: Map<string, EntryRow>,
): AffiliationCandidate {
  const poleId = String(row['杆塔编号'] ?? '')
  const segmentId = String(row['区段编号'] ?? '')
  const markerId = String(row['标桩编号'] ?? '')
  const affiliationActive = isAffiliationActive(row)
  const segmentRow = segmentByNo.get(segmentId)
  const segmentActive = isSegmentStillActive(segmentRow)
  const invalidReason = !affiliationActive
    ? `归属登记${row['登记编号'] ?? ''}已${row.status}，归属失效，不能支撑确认`
    : !segmentActive
      ? `区段${segmentId}已被撤回，归属失效，不能支撑确认`
      : ''
  return {
    affiliationRow: row,
    poleId,
    segmentId,
    markerId,
    affiliationActive,
    segmentActive,
    valid: affiliationActive && segmentActive,
    invalidReason,
  }
}

export interface PoleAffiliationResult {
  poleId: string
  candidates: AffiliationCandidate[]
  validCandidates: AffiliationCandidate[]
}

/**
 * 按塔号筛选归属：只计算并返回该塔的候选区段与标桩，
 * 面板首屏只需渲染这几行，而不是全部 杆塔数 × 区段数 行。
 */
export function queryPoleAffiliations(
  poleId: string,
  affiliationRows: EntryRow[],
  segmentRows: EntryRow[],
): PoleAffiliationResult {
  const keyword = poleId.trim()
  const segmentByNo = new Map(segmentRows.map((row) => [String(row['区段编号'] ?? ''), row]))
  const index = indexAffiliationsByPole(affiliationRows)
  const matched = keyword ? (index.get(keyword) ?? []) : affiliationRows
  const candidates = matched.map((row) => enrichAffiliation(row, segmentByNo))
  return {
    poleId: keyword,
    candidates,
    validCandidates: candidates.filter((candidate) => candidate.valid),
  }
}

/**
 * 查找某塔除指定归属之外的替代有效候选。
 * 复核待办在原归属失效时用它补入替代区段，并记录来源登记编号。
 */
export function findReplacementCandidates(
  poleId: string,
  excludeAffiliationId: number,
  affiliationRows: EntryRow[],
  segmentRows: EntryRow[],
): AffiliationCandidate[] {
  const result = queryPoleAffiliations(poleId, affiliationRows, segmentRows)
  return result.validCandidates.filter(
    (candidate) => Number(candidate.affiliationRow.id) !== Number(excludeAffiliationId),
  )
}

/**
 * 现场测量与候选是否相符：测量文本命中候选的区段编号、标桩编号或位置描述即视为相符。
 */
export function measurementMatchesCandidate(
  measurement: string,
  candidate: AffiliationCandidate,
  postedRows: EntryRow[] = [],
): boolean {
  const text = measurement.trim()
  if (!text) return false
  if (candidate.segmentId && text.includes(candidate.segmentId)) return true
  if (candidate.markerId && text.includes(candidate.markerId)) return true
  const marker = postedRows.find((row) => String(row['标桩编号'] ?? '') === candidate.markerId)
  const location = marker ? String(marker['位置描述'] ?? '') : ''
  return !!location && text.includes(location)
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
