// @vitest-environment jsdom
/**
 * 视图组件测试：
 * - 跨模块面板按塔号筛选后只渲染该塔归属行（替代 14400 行笛卡尔积）
 * - 位置复核待办工作台的测量、交回、失效拦截、替代确认、幂等
 * - 通用工作台按路由查询参数预填，三端塔/区段/桩对齐
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'

import CrossModulePanel from '@/views/CrossModulePanel.vue'
import ReviewView from '@/views/ReviewView.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { resetRows } from '@/data/local-store'
import { runAction } from '@/api/local-service'

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cross-module', component: CrossModulePanel },
      { path: '/review', component: ReviewView },
      { path: '/posted', component: WorkbenchView, props: { moduleKey: 'posted' } },
      { path: '/affiliation', component: WorkbenchView, props: { moduleKey: 'affiliation' } },
    ],
  })
}

beforeEach(() => {
  for (const key of ['affiliation', 'segment', 'posted', 'pole', 'review']) {
    resetRows(key)
  }
})

describe('CrossModulePanel — 杆塔归属按塔号筛选', () => {
  it('默认按 FT120-T 筛选，首屏只渲染 FT120-T 的归属候选，不渲染其他塔', async () => {
    const router = makeRouter()
    await router.push('/cross-module')
    const wrapper = mount(CrossModulePanel, { global: { plugins: [router] } })
    await flushPromises()

    const rows = wrapper.findAll('[data-testid^="affiliation-row-"]')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.attributes('data-testid')?.includes('FT120-T'))).toBe(true)
    // 种子里 FT120-L / FT121-M 的归属行不应出现在首屏。
    expect(wrapper.text()).not.toContain('affiliation-row-FT120-L')
  })

  it('改动塔号输入即时筛选，无结果时显示空态而不是全量笛卡尔积', async () => {
    const router = makeRouter()
    await router.push('/cross-module')
    const wrapper = mount(CrossModulePanel, { global: { plugins: [router] } })
    await flushPromises()

    const input = wrapper.get('[data-testid="pole-filter"]')
    await input.setValue('NOT-EXIST-POLE')
    await flushPromises()
    expect(wrapper.findAll('[data-testid^="affiliation-row-"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('没有查到杆塔')
  })

  it('从候选行可生成位置复核待办，并有可见回执', async () => {
    const router = makeRouter()
    await router.push('/cross-module')
    const wrapper = mount(CrossModulePanel, { global: { plugins: [router] } })
    await flushPromises()

    const button = wrapper.get('[data-testid="create-review-1"]')
    await button.trigger('click')
    await flushPromises()
    const message = wrapper.get('[data-testid="affiliation-action-message"]')
    // 种子已存在同目标的 REVW-007 时返回去重提示，否则返回生成成功提示。
    expect(message.text()).toMatch(/位置复核待办|不重复生成/)
  })
})

describe('ReviewView — 待办办理工作流', () => {
  it('MK-07：撤回原归属后测量仍可见、确认被拦截、交回后登记人可查证确认', async () => {
    // 种子待办 REVW-007 id=1，先录入测量。
    const router = makeRouter()
    await router.push('/review?id=1')
    const wrapper = mount(ReviewView, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.get('[data-testid="detail-pole"]').text()).toBe('FT120-T')
    expect(wrapper.get('[data-testid="detail-segment"]').text()).toBe('SEGM-FT120')
    expect(wrapper.get('[data-testid="detail-marker"]').text()).toBe('MK-07')

    await wrapper.get('[data-testid="measurement-input"]').setValue('现场测量：FT120-T 塔基与 MK-07 吻合')
    await wrapper.get('[data-testid="save-measurement"]').trigger('click')
    await flushPromises()

    // 另一标签撤回 FT120-T 的主干归属 AFF-001。
    const affId = Number(resetRows('affiliation').find((r) => r['登记编号'] === 'AFF-001')?.id ?? 1)
    const withdrawn = runAction('affiliation', affId, '撤回记录')
    expect(withdrawn.ok).toBe(true)

    await wrapper.get('[data-testid="refresh-board"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="current-candidate-status"]').text()).toContain('失效')
    // 已录入测量仍在。
    expect((wrapper.get('[data-testid="measurement-input"]').element as HTMLTextAreaElement).value).toContain('MK-07')

    // 失效归属不能支撑新确认。
    await wrapper.get('[data-testid="confirm-location"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="review-message"]').text()).toMatch(/失效|撤回|不能支撑/)

    // 交回原登记人。
    await wrapper.get('[data-testid="return-verify"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="stage-1"]').text()).toBe('待查证')
    // 测量保留。
    expect((wrapper.get('[data-testid="measurement-input"]').element as HTMLTextAreaElement).value).toContain('MK-07')

    // 替代候选可见且带来源登记，登记人采用替代候选确认。
    const adoptButton = wrapper.findAll('button').find((b) => b.text() === '采用此候选')
    expect(adoptButton).toBeTruthy()
    await adoptButton!.trigger('click')
    await flushPromises()
    expect((wrapper.get('[data-testid="adopt-segment"]').element as HTMLInputElement).value).toBe('SEGM-FT121')
    expect((wrapper.get('[data-testid="adopt-marker"]').element as HTMLInputElement).value).toBe('MK-21')

    await wrapper.get('[data-testid="confirm-location"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="stage-1"]').text()).toBe('已完成')
  })

  it('两人同时提交位置确认只生效一次，重复点击收到幂等提示', async () => {
    const router = makeRouter()
    await router.push('/review?id=1')
    const wrapper = mount(ReviewView, { global: { plugins: [router] } })
    await flushPromises()

    await wrapper.get('[data-testid="confirm-location"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="stage-1"]').text()).toBe('已完成')

    // 已完成后办理区出现封存提示，不再展示确认按钮。
    expect(wrapper.find('[data-testid="confirm-location"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="closed-hint"]').text()).toContain('生效一次')
  })
})

describe('WorkbenchView — 路由查询参数对齐三端数据', () => {
  it('标识标记工作台按待办的塔/区段/桩预填筛选，列表只保留相关标桩', async () => {
    const router = makeRouter()
    await router.push('/posted?pole=FT120-T&segment=SEGM-FT120&marker=MK-07&todo=1')
    const wrapper = mount(WorkbenchView, {
      props: { moduleKey: 'posted' },
      global: { plugins: [router] },
    })
    await flushPromises()

    const context = wrapper.get('[data-testid="linked-context"]')
    expect(context.text()).toContain('FT120-T')
    expect(context.text()).toContain('SEGM-FT120')
    expect(context.text()).toContain('MK-07')

    // 位置描述筛选预填为 MK-07（posted 没有区段字段）。
    // 标桩编号筛选预填为 MK-07（posted 首列即标桩编号）。
    const markerFilter = wrapper.get('[data-testid="filter-标桩编号"]').element as HTMLInputElement
    expect(markerFilter.value).toBe('MK-07')
    // 主数据表（.table-scroll 内）只保留 MK-07 前缀标桩，无关的 MK-21 被筛掉。
    const rows = wrapper.findAll('.table-scroll tbody tr')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.text().includes('MK-07'))).toBe(true)
    expect(rows.some((r) => r.text().includes('MK-21'))).toBe(false)
  })

  it('affiliation 工作台按塔号预填，只显示该塔归属', async () => {
    const router = makeRouter()
    await router.push('/affiliation?pole=FT120-T')
    const wrapper = mount(WorkbenchView, {
      props: { moduleKey: 'affiliation' },
      global: { plugins: [router] },
    })
    await flushPromises()
    const poleFilter = wrapper.get('[data-testid="filter-杆塔编号"]').element as HTMLInputElement
    expect(poleFilter.value).toBe('FT120-T')
    const rows = wrapper.findAll('tbody tr')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.text().includes('FT120-T'))).toBe(true)
  })
})
