/**
 * 位置复核待办（review）领域
 *
 * 状态机：
 *   生成待办            → 待复核（核查员办理）
 *   待复核 --交回查证--> 待查证（回到原登记人，是一笔可办理的查证）
 *   待查证 --确认位置--> 已完成（登记人查证后确认）
 *   待复核 --确认位置--> 已完成（核查员按测量继续办理现有归属）
 *
 * 关键规则：
 * - 已失效的归属（归属撤回或区段撤回）不能支撑新的位置确认；
 * - 位置确认按「待办编号 + 塔/区段/桩」幂等，两人同时提交只生效一次；
 * - 交回不清除已录入的现场测量，再次打开仍可查看；
 * - 替代区段必须能追溯到补入它的那笔归属登记编号。
 */
import type { EntryRow } from '@/data/types'

export const MODULE = 'review'
export const ENTITY = '位置复核待办'
export const NAME = '位置复核待办'
export const OPERATION_TERM = '生成待办'
export const FIELDS = [
  '待办编号', '杆塔编号', '区段编号', '标桩编号', '现场测量', '登记人', '核查员',
  '结论', '替代来源记录', '登记编号', '负责人', '生效版本', '附注',
]
export const REQUIRED_FIELDS = ['待办编号', '杆塔编号', '区段编号', '标桩编号']
export const STATUS_ORDER = ['待复核', '待查证', '已完成']
export const ACTION_RULES: Record<string, string> = {
  生成待办: '待复核',
  交回查证: '待查证',
  确认位置: '已完成',
}

/** 待办处于哪个角色的办理队列。 */
export type ReviewStage = '待复核' | '待查证' | '已完成'

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function stageOf(row: EntryRow): ReviewStage {
  const status = String(row.status ?? '')
  return STATUS_ORDER.includes(status) ? (status as ReviewStage) : '待复核'
}

/** 已完成的待办不再接受任何办理动作（幂等的第一道闸门）。 */
export function isClosed(row: EntryRow): boolean {
  return stageOf(row) === '已完成'
}

/** 交回查证只有核查员在「待复核」阶段可以做。 */
export function canReturnForVerification(row: EntryRow): boolean {
  return stageOf(row) === '待复核'
}

/**
 * 位置确认的可办理阶段：
 * - 待复核：核查员按测量继续办理与测量相符的现有归属；
 * - 待查证：原登记人收到可办理的查证后确认真实采用的塔/区段/桩。
 */
export function canConfirmLocation(row: EntryRow): boolean {
  return stageOf(row) === '待复核' || stageOf(row) === '待查证'
}

export interface ReviewDecisionInput {
  row: EntryRow
  /** 本次确认实际采用的塔/区段/桩。 */
  poleId: string
  segmentId: string
  markerId: string
  /** 候选当前是否仍有效（归属与区段均未撤回）。 */
  candidateValid: boolean
  /** 失效原因，供回执展示。 */
  invalidReason?: string
}

export type ReviewDecision =
  | { ok: true; stage: ReviewStage }
  | { ok: false; message: string }

/**
 * 位置确认的纯规则校验：已完成待办幂等拦截、阶段校验、失效归属拦截。
 * 持久化与冲突检测在 local-service 里完成。
 */
export function decideLocationConfirmation(input: ReviewDecisionInput): ReviewDecision {
  const { row, candidateValid, invalidReason } = input
  if (isClosed(row)) {
    return {
      ok: false,
      message: `待办${row['待办编号'] ?? ''}已完成，位置确认只生效一次，不能重复确认`,
    }
  }
  if (!canConfirmLocation(row)) {
    return { ok: false, message: `待办当前状态「${row.status}」不可办理位置确认` }
  }
  if (!candidateValid) {
    return {
      ok: false,
      message: invalidReason || '该归属已失效，不能支撑新的位置确认，请改交回查证或选择有效候选',
    }
  }
  return { ok: true, stage: stageOf(row) }
}

/** 交回查证的纯规则校验，并保证已录入测量会被保留（不在此清空任何字段）。 */
export function decideReturnForVerification(row: EntryRow): ReviewDecision {
  if (isClosed(row)) {
    return { ok: false, message: `待办${row['待办编号'] ?? ''}已完成，不能再交回查证` }
  }
  if (!canReturnForVerification(row)) {
    return { ok: false, message: `待办当前状态「${row.status}」只能由原登记人查证，不能再次交回` }
  }
  return { ok: true, stage: '待查证' }
}

/**
 * 两人同时提交位置确认的幂等键：同一待办只允许一次确认。
 * 服务层在落盘前用它比对已完成记录，保证并发/重复提交只生效一次。
 */
export function confirmationDedupKey(row: Pick<EntryRow, 'id'> | EntryRow): string {
  return `review:${Number(row.id)}:confirmed`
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
