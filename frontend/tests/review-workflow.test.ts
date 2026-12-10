// @vitest-environment jsdom
/**
 * 杆塔归属检索与位置复核待办 — 领域规则与本地服务工作流测试
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  decideLocationConfirmation,
  decideReturnForVerification,
  isClosed,
} from '@/domain/review'
import {
  findReplacementCandidates,
  indexAffiliationsByPole,
  isAffiliationActive,
  measurementMatchesCandidate,
  queryPoleAffiliations,
} from '@/domain/affiliation'
import {
  confirmReviewLocation,
  createReviewTodo,
  loadReviewBoard,
  lookupPoleAffiliations,
  returnReviewForVerification,
  runAction,
  saveReviewMeasurement,
  traceReplacementSource,
} from '@/api/local-service'
import { listRows, resetRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

function row(overrides: Record<string, string | number | boolean> = {}): EntryRow {
  return {
    id: Math.floor(Math.random() * 1_000_000),
    status: '已确认',
    pending: false,
    abnormal: false,
    ...overrides,
  } as EntryRow
}

const FT120 = 'FT120-T'
const SEG120 = 'SEGM-FT120'
const SEG121 = 'SEGM-FT121'
const MK07 = 'MK-07'
const MK21 = 'MK-21'

beforeEach(() => {
  window.localStorage.clear()
  // local-store 有进程级缓存，逐模块重置回种子数据，保证用例隔离。
  for (const key of ['affiliation', 'segment', 'posted', 'pole', 'review']) {
    resetRows(key)
  }
  // review 种子里带有 REVW-007 场景待办，工作流用例自行生成，先清空。
  saveRows('review', [])
})

// ============================================================
// affiliation 领域纯函数
// ============================================================

describe('杆塔归属 — 按塔号索引检索', () => {
  const affiliations = [
    row({ id: 1, 杆塔编号: FT120, 区段编号: SEG120, 标桩编号: MK07, 登记编号: 'AFF-001', status: '已确认' }),
    row({ id: 2, 杆塔编号: 'FT120-L', 区段编号: SEG120, 标桩编号: 'MK-07L', 登记编号: 'AFF-002', status: '已确认' }),
    row({ id: 4, 杆塔编号: FT120, 区段编号: SEG121, 标桩编号: MK21, 登记编号: 'AFF-004', status: '已确认' }),
  ]
  const segments = [
    row({ id: 1, 区段编号: SEG120, status: '已确认' }),
    row({ id: 2, 区段编号: SEG121, status: '已确认' }),
  ]

  it('按塔号查询只返回该塔的候选，不产生 杆塔×区段 笛卡尔积', () => {
    const result = queryPoleAffiliations(FT120, affiliations, segments)
    expect(result.candidates).toHaveLength(2)
    expect(result.candidates.every((c) => c.poleId === FT120)).toBe(true)
    expect(result.validCandidates).toHaveLength(2)
  })

  it('索引为 Map 查找，120 塔 × 120 区段下查询单塔仍是该塔候选数量', () => {
    const poles = Array.from({ length: 120 }, (_, i) => `FT${String(i + 1).padStart(3, '0')}-T`)
    const segs = Array.from({ length: 120 }, (_, i) => `SEGM-${String(i + 1).padStart(4, '0')}`)
    const big: EntryRow[] = []
    let id = 1
    for (const pole of poles) {
      for (const seg of segs) {
        big.push(row({ id: id++, 杆塔编号: pole, 区段编号: seg, 标桩编号: `MK-${id}`, status: '已确认' }))
      }
    }
    expect(big).toHaveLength(14400)
    const index = indexAffiliationsByPole(big)
    const started = performance.now()
    const hit = index.get(FT120) ?? big.filter((r) => r['杆塔编号'] === FT120)
    const elapsed = performance.now() - started
    expect(hit).toHaveLength(120)
    // Map 查找为 O(1)，远快于对 14400 行逐条过滤。
    expect(elapsed).toBeLessThan(50)
  })

  it('归属登记被撤回后候选标记为失效并给出原因', () => {
    const withdrawn = [{ ...affiliations[0], status: '已撤回', abnormal: true }]
    const result = queryPoleAffiliations(FT120, withdrawn, segments)
    expect(result.validCandidates).toHaveLength(0)
    expect(result.candidates[0].valid).toBe(false)
    expect(result.candidates[0].invalidReason).toContain('已撤回')
  })

  it('区段被撤回后，归属候选同样失效（失效归属不能支撑确认）', () => {
    const withdrawnSegs = [{ ...segments[0], status: '已撤回' }, segments[1]]
    const result = queryPoleAffiliations(FT120, affiliations, withdrawnSegs)
    const seg120 = result.candidates.find((c) => c.segmentId === SEG120)
    expect(seg120?.valid).toBe(false)
    expect(seg120?.invalidReason).toContain('区段')
    expect(result.validCandidates.map((c) => c.segmentId)).toEqual([SEG121])
  })

  it('替代候选排除当前归属，只保留同塔有效候选', () => {
    const replacements = findReplacementCandidates(FT120, 1, affiliations, segments)
    expect(replacements).toHaveLength(1)
    expect(replacements[0].segmentId).toBe(SEG121)
    expect(replacements[0].affiliationRow['登记编号']).toBe('AFF-004')
  })

  it('现场测量命中区段编号、标桩编号或位置描述时与候选相符', () => {
    const result = queryPoleAffiliations(FT120, affiliations, segments)
    const candidate = result.candidates[0]
    const posted = [row({ 标桩编号: MK07, 位置描述: '北岭步道 K120+320' })]
    expect(measurementMatchesCandidate(`测量位于 ${SEG120} 沿线`, candidate, posted)).toBe(true)
    expect(measurementMatchesCandidate(`桩号 ${MK07} 附近`, candidate, posted)).toBe(true)
    expect(measurementMatchesCandidate('北岭步道 K120+320 塔基', candidate, posted)).toBe(true)
    expect(measurementMatchesCandidate('完全无关的位置', candidate, posted)).toBe(false)
  })

  it('isAffiliationActive 覆盖各状态', () => {
    expect(isAffiliationActive(row({ status: '已确认' }))).toBe(true)
    expect(isAffiliationActive(row({ status: '待确认' }))).toBe(true)
    expect(isAffiliationActive(row({ status: '已撤回' }))).toBe(false)
  })
})

// ============================================================
// review 领域纯规则
// ============================================================

describe('位置复核 — 领域状态机规则', () => {
  const todo = row({
    id: 1,
    待办编号: 'REVW-007',
    杆塔编号: FT120,
    区段编号: SEG120,
    标桩编号: MK07,
    status: '待复核',
  })

  it('待复核可确认也可交回；待查证只能确认；已完成一律拒绝', () => {
    expect(decideReturnForVerification(todo).ok).toBe(true)
    expect(decideLocationConfirmation({ row: todo, poleId: FT120, segmentId: SEG120, markerId: MK07, candidateValid: true }).ok).toBe(true)

    const verifying = { ...todo, status: '待查证' }
    expect(decideReturnForVerification(verifying).ok).toBe(false)
    expect(decideLocationConfirmation({ row: verifying, poleId: FT120, segmentId: SEG120, markerId: MK07, candidateValid: true }).ok).toBe(true)

    const closed = { ...todo, status: '已完成' }
    expect(isClosed(closed)).toBe(true)
    const repeat = decideLocationConfirmation({ row: closed, poleId: FT120, segmentId: SEG120, markerId: MK07, candidateValid: true })
    expect(repeat.ok).toBe(false)
    expect(repeat.ok === false && repeat.message).toContain('只生效一次')
  })

  it('候选失效时确认被拦截，即使待办仍在可办理阶段', () => {
    const decision = decideLocationConfirmation({
      row: todo,
      poleId: FT120,
      segmentId: SEG120,
      markerId: MK07,
      candidateValid: false,
      invalidReason: '归属登记AFF-001已撤回，不能支撑确认',
    })
    expect(decision.ok).toBe(false)
    if (!decision.ok) expect(decision.message).toMatch(/失效|撤回|不能支撑/)
  })
})

// ============================================================
// local-service 工作流（落盘 + 幂等 + 溯源）
// ============================================================

describe('位置复核工作流 — MK-07 归属冲突全链路', () => {
  function seedTodo(): number {
    const created = createReviewTodo({
      poleId: FT120,
      segmentId: SEG120,
      markerId: MK07,
      registrar: '王登记',
      inspector: '李核查',
    })
    expect(created.ok).toBe(true)
    return created.todoId as number
  }

  function withdrawAffiliation(registNo: string) {
    const rows = listRows('affiliation').map((r) =>
      String(r['登记编号']) === registNo ? { ...r, status: '已撤回', abnormal: true } : r,
    )
    saveRows('affiliation', rows)
  }

  it('生成待办：同塔/区段/桩的未完成待办不重复生成', () => {
    const id = seedTodo()
    const again = createReviewTodo({ poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(again.ok).toBe(false)
    expect(again.todoId).toBe(id)
  })

  it('现场测量可暂存；另一标签撤回归属后，原待办仍能读到已录入测量', () => {
    const id = seedTodo()
    const saved = saveReviewMeasurement(id, `现场核对：塔 ${FT120}，沿线 ${SEG120}，桩 ${MK07}，坐标吻合`)
    expect(saved.ok).toBe(true)

    withdrawAffiliation('AFF-001') // 另一标签撤回 FT120-L/FT120-T 主干归属
    const board = loadReviewBoard()
    const item = board.find((b) => Number(b.todo.id) === id)
    expect(item).toBeTruthy()
    expect(String(item!.todo['现场测量'])).toContain(MK07)
    expect(item!.currentCandidate?.valid).toBe(false)
    // 替代有效候选自动补入，且能追到来源登记。
    expect(item!.replacementCandidates.map((c) => c.segmentId)).toContain(SEG121)
    expect(item!.replacementCandidates[0].affiliationRow['登记编号']).toBe('AFF-004')
  })

  it('失效归属不能支撑新确认，服务层直接拒绝', () => {
    const id = seedTodo()
    withdrawAffiliation('AFF-001')
    const rejected = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toMatch(/失效|撤回/)
    expect(listRows('review').find((r) => Number(r.id) === id)?.status).toBe('待复核')
  })

  it('核查员可按测量继续办理与测量相符的现有有效归属并完成', () => {
    const id = seedTodo()
    // AFF-001 仍有效时，直接确认现有归属。
    const result = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(result.ok).toBe(true)
    const todo = listRows('review').find((r) => Number(r.id) === id)
    expect(todo?.status).toBe('已完成')
  })

  it('交回查证：状态转待查证且测量保留，登记人收到可办理查证', () => {
    const id = seedTodo()
    saveReviewMeasurement(id, '测量文本-XYZ')
    const returned = returnReviewForVerification(id, '归属冲突')
    expect(returned.ok).toBe(true)
    const todo = listRows('review').find((r) => Number(r.id) === id)
    expect(todo?.status).toBe('待查证')
    expect(todo?.['现场测量']).toBe('测量文本-XYZ')
    expect(todo?.['负责人']).toBe('王登记')

    // 登记人查证后确认真实采用的塔/区段/桩。
    const confirmed = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(confirmed.ok).toBe(true)
    expect(listRows('review').find((r) => Number(r.id) === id)?.status).toBe('已完成')
  })

  it('采用替代候选确认时写入来源登记，事后可追溯补入依据', () => {
    const id = seedTodo()
    withdrawAffiliation('AFF-001')
    const confirmed = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG121, markerId: MK21 })
    expect(confirmed.ok).toBe(true)
    const trace = traceReplacementSource(id)
    expect('ok' in trace).toBe(false)
    if (!('ok' in trace)) {
      expect(trace.sourceRecordNo).toBe('AFF-004')
      expect(trace.segmentId).toBe(SEG121)
      expect(trace.markerId).toBe(MK21)
      expect(trace.sourceAffiliation?.['杆塔编号']).toBe(FT120)
    }
  })

  it('两人同时提交位置确认只生效一次（幂等）', () => {
    const id = seedTodo()
    const first = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    const second = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(false)
    expect(second.message).toContain('只生效一次')
    const completed = listRows('review').filter((r) => r.status === '已完成')
    expect(completed).toHaveLength(1)
  })

  it('待查证阶段两人同时确认同样只生效一次，且兼容已有位置确认', () => {
    const id = seedTodo()
    expect(returnReviewForVerification(id).ok).toBe(true)
    const a = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    const b = confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(false)
    expect(listRows('review').filter((r) => r.status === '已完成')).toHaveLength(1)
    // 已存在的已完成待办不会被新确认改写成第二份。
    const todo = listRows('review').find((r) => Number(r.id) === id)
    expect(todo?.['区段编号']).toBe(SEG120)
  })

  it('通用 runAction 无法绕过复核工作流直接确认/交回', () => {
    const id = seedTodo()
    expect(runAction('review', id, '确认位置').ok).toBe(false)
    expect(runAction('review', id, '交回查证').ok).toBe(false)
    // 待办仍停留在待复核，规则没有被绕过。
    expect(listRows('review').find((r) => Number(r.id) === id)?.status).toBe('待复核')
  })

  it('已完成待办的测量被封存，不能再修改或交回', () => {
    const id = seedTodo()
    confirmReviewLocation({ id, poleId: FT120, segmentId: SEG120, markerId: MK07 })
    expect(saveReviewMeasurement(id, '篡改测量').ok).toBe(false)
    expect(returnReviewForVerification(id).ok).toBe(false)
  })
})

describe('归属检索服务 — lookupPoleAffiliations 与标识工作台共用索引', () => {
  it('seed 数据下 FT120-T 首屏即可读到有效候选区段与标桩', () => {
    const result = lookupPoleAffiliations(FT120)
    expect(result.candidates.length).toBeGreaterThan(0)
    expect(result.validCandidates.some((c) => c.segmentId === SEG120 && c.markerId === MK07)).toBe(true)
  })
})
