<template>
  <section class="page">
    <header class="page-head">
      <div>
        <h2>跨模块数据流</h2>
        <p class="page-desc">光缆巡检各领域服务之间的交叉索引与联动计算，展示数据在模块间的流转关系。</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" type="button" @click="refresh">刷新数据</button>
      </div>
    </header>

    <!-- 概览卡片 -->
    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">跨模块链路数</span>
        <strong class="stat-value">{{ totalLinks }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">异常触发项</span>
        <strong class="stat-value">{{ totalTriggers }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">关联模块数</span>
        <strong class="stat-value">{{ involvedModules }}</strong>
      </article>
    </div>

    <!-- 1. 杆塔归属检索（按塔号筛选，不再渲染杆塔×区段全量笛卡尔积） -->
    <details open class="flow-section">
      <summary>杆塔 → 区段/标桩 归属检索</summary>
      <div class="affiliation-toolbar">
        <form class="filter-bar" @submit.prevent>
          <label class="filter-item">
            <span>杆塔编号</span>
            <input
              v-model="poleKeyword"
              list="pole-options"
              data-testid="pole-filter"
              placeholder="按塔号筛选，如 FT120-T"
            />
            <datalist id="pole-options">
              <option v-for="poleId in poleOptions" :key="poleId" :value="poleId" />
            </datalist>
          </label>
          <button class="btn" type="button" data-testid="pole-query" @click="applyPoleFilter">查询</button>
          <button class="btn ghost" type="button" data-testid="pole-reset" @click="resetPoleFilter">重置条件</button>
          <span class="page-desc">
            归属登记 {{ affiliationTotal }} 笔，当前命中 {{ affiliationResult.candidates.length }} 个候选，
            其中有效 {{ affiliationResult.validCandidates.length }} 个
          </span>
        </form>
        <p v-if="actionMessage" class="action-message" :class="actionOk ? 'ok-text' : 'error-text'" data-testid="affiliation-action-message">
          {{ actionMessage }}
        </p>
        <table class="data-table" data-testid="affiliation-table">
          <thead>
            <tr>
              <th>杆塔编号</th><th>候选区段</th><th>标桩编号</th><th>归属状态</th><th>区段状态</th><th>是否有效</th><th>来源登记</th><th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="candidate in affiliationResult.candidates"
              :key="String(candidate.affiliationRow.id)"
              :data-testid="`affiliation-row-${candidate.poleId}-${candidate.segmentId}`"
              :class="{ 'invalid-row': !candidate.valid }"
            >
              <td>{{ candidate.poleId }}</td>
              <td>{{ candidate.segmentId }}</td>
              <td>{{ candidate.markerId }}</td>
              <td>{{ candidate.affiliationRow.status }}</td>
              <td>{{ candidate.segmentActive ? '有效' : '已撤回' }}</td>
              <td :class="candidate.valid ? 'ok-text' : 'error-text'">
                {{ candidate.valid ? '有效候选' : `失效：${candidate.invalidReason}` }}
              </td>
              <td>{{ candidate.affiliationRow['登记编号'] ?? candidate.affiliationRow.id }}</td>
              <td class="row-actions">
                <button
                  class="link"
                  type="button"
                  :data-testid="`create-review-${candidate.affiliationRow.id}`"
                  @click="createTodo(candidate)"
                >
                  生成位置复核待办
                </button>
                <RouterLink
                  class="link"
                  :to="`/posted?pole=${encodeURIComponent(candidate.poleId)}&segment=${encodeURIComponent(candidate.segmentId)}&marker=${encodeURIComponent(candidate.markerId)}`"
                >
                  打开标识标记工作台
                </RouterLink>
              </td>
            </tr>
            <tr v-if="!affiliationResult.candidates.length">
              <td colspan="8" class="empty-state">
                {{ poleKeyword ? `没有查到杆塔「${poleKeyword}」的归属记录` : '输入杆塔编号后查询归属候选' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <!-- 2. 衰减异常触发故障 -->
    <details class="flow-section">
      <summary>光时域测试 → 故障定位 衰减异常检测</summary>
      <table class="data-table">
        <thead>
          <tr><th>区段编号</th><th>衰减值(dB/km)</th><th>是否异常</th><th>建议</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.otFaultTriggers" :key="i" :class="{ 'triggered-row': item.triggered }">
            <td>{{ item.otRow['区段编号'] ?? '—' }}</td>
            <td>{{ item.attenuation }}</td>
            <td :class="item.triggered ? 'error-text' : ''">{{ item.triggered ? '异常' : '正常' }}</td>
            <td>{{ item.faultReason }}</td>
          </tr>
          <tr v-if="!data.otFaultTriggers.length"><td colspan="4" class="empty-state">暂无测试数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 3. 故障-抢修链 -->
    <details class="flow-section">
      <summary>故障定位 → 抢修记录 抢修链</summary>
      <table class="data-table">
        <thead>
          <tr><th>故障区段</th><th>断点距离</th><th>抢修方案</th><th>故障清除</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.faultRecoverChains" :key="i" :class="{ 'cleared-row': item.faultCleared }">
            <td>{{ item.faultRow['区段编号'] ?? '—' }}</td>
            <td>{{ item.faultRow['断点距离'] ?? '—' }}</td>
            <td>{{ item.recoverPlan || '未安排抢修' }}</td>
            <td>{{ item.faultCleared ? '已清除' : '未清除' }}</td>
          </tr>
          <tr v-if="!data.faultRecoverChains.length"><td colspan="4" class="empty-state">暂无故障数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 4. 接头熔接损耗 -->
    <details class="flow-section">
      <summary>接头记录 → 光缆区段 熔接损耗统计</summary>
      <table class="data-table">
        <thead>
          <tr><th>接头编号</th><th>熔接损耗(dB)</th><th>归属区段</th><th>累积损耗(dB)</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.spliceAttenuationLinks" :key="i">
            <td>{{ item.spliceRow['接头编号'] ?? '—' }}</td>
            <td>{{ item.spliceLoss }}</td>
            <td>{{ item.segmentId }}</td>
            <td :class="item.accumulatedLoss > 0.5 ? 'error-text' : ''">{{ item.accumulatedLoss }}</td>
          </tr>
          <tr v-if="!data.spliceAttenuationLinks.length"><td colspan="4" class="empty-state">暂无接头数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 5. 路径变更影响 -->
    <details class="flow-section">
      <summary>路径变更 → 区段/杆塔 影响评估</summary>
      <table class="data-table">
        <thead>
          <tr><th>变更原因</th><th>影响程度</th><th>影响区段数</th><th>影响杆塔数</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.routeImpacts" :key="i">
            <td>{{ item.routeRow['变更原因'] ?? '—' }}</td>
            <td>
              <span :class="'impact-' + item.impactLevel">{{ { high: '高', medium: '中', low: '低' }[item.impactLevel] }}</span>
            </td>
            <td>{{ item.affectedSegments.length }}</td>
            <td>{{ item.affectedPoles.length }}</td>
          </tr>
          <tr v-if="!data.routeImpacts.length"><td colspan="4" class="empty-state">暂无变更数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 6. 余量-路径规划 -->
    <details class="flow-section">
      <summary>余量记录 → 路径变更 规划建议</summary>
      <table class="data-table">
        <thead>
          <tr><th>区段编号</th><th>备缆长度(m)</th><th>支持变更</th><th>建议</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.marginRouteAdvices" :key="i">
            <td>{{ item.segmentId }}</td>
            <td>{{ item.cableLength }}</td>
            <td>{{ item.canSupportReroute ? '是' : '否' }}</td>
            <td>{{ item.advice }}</td>
          </tr>
          <tr v-if="!data.marginRouteAdvices.length"><td colspan="4" class="empty-state">暂无余量数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 7. 巡线计划-报告 -->
    <details class="flow-section">
      <summary>巡线安排 → 巡线报告 执行状态</summary>
      <table class="data-table">
        <thead>
          <tr><th>区段编号</th><th>计划日期</th><th>巡线人员</th><th>报告状态</th><th>发现问题</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.planReportLinks" :key="i">
            <td>{{ item.planRow['区段编号'] ?? '—' }}</td>
            <td>{{ item.planRow['计划日期'] ?? '—' }}</td>
            <td>{{ item.planRow['巡线人员'] ?? '—' }}</td>
            <td>{{ item.hasReport ? '已报告' : '未报告' }}</td>
            <td>{{ item.reportIssue || '—' }}</td>
          </tr>
          <tr v-if="!data.planReportLinks.length"><td colspan="5" class="empty-state">暂无计划数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 8. 报告触发 -->
    <details class="flow-section">
      <summary>巡线报告 → 故障/接头 问题触发</summary>
      <table class="data-table">
        <thead>
          <tr><th>巡线日期</th><th>区段编号</th><th>发现问题</th><th>触发项</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.reportTriggers" :key="i">
            <td>{{ item.reportRow['巡线日期'] ?? '—' }}</td>
            <td>{{ item.reportRow['区段编号'] ?? '—' }}</td>
            <td>{{ item.issue }}</td>
            <td class="error-text">{{ item.triggerReason }}</td>
          </tr>
          <tr v-if="!data.reportTriggers.length"><td colspan="4" class="empty-state">暂无报告数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 9. 鸟害-路径建议 -->
    <details class="flow-section">
      <summary>鸟害记录 → 路径变更 防护建议</summary>
      <table class="data-table">
        <thead>
          <tr><th>区段编号</th><th>鸟粪等级</th><th>防护措施</th><th>建议变更</th><th>原因</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.colonyRouteSuggestions" :key="i">
            <td>{{ item.colonyRow['区段编号'] ?? '—' }}</td>
            <td>{{ item.level }}</td>
            <td>{{ item.protection }}</td>
            <td :class="item.suggestReroute ? 'error-text' : ''">{{ item.suggestReroute ? '建议变更' : '暂不' }}</td>
            <td>{{ item.reason }}</td>
          </tr>
          <tr v-if="!data.colonyRouteSuggestions.length"><td colspan="5" class="empty-state">暂无鸟害数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 10. 仪器校准 -->
    <details class="flow-section">
      <summary>仪器台账 → 光时域测试 校准可靠性</summary>
      <table class="data-table">
        <thead>
          <tr><th>仪器编号</th><th>型号</th><th>校准日期</th><th>距校准天数</th><th>状态</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.deviceCalibrationChecks" :key="i">
            <td>{{ item.deviceRow['仪器编号'] ?? '—' }}</td>
            <td>{{ item.deviceRow['仪器型号'] ?? '—' }}</td>
            <td>{{ item.calibrateDate }}</td>
            <td>{{ item.daysSinceCalibration }}</td>
            <td :class="item.expired ? 'error-text' : ''">{{ item.warning }}</td>
          </tr>
          <tr v-if="!data.deviceCalibrationChecks.length"><td colspan="5" class="empty-state">暂无仪器数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 11. 标识标记关联 -->
    <details class="flow-section">
      <summary>标识标记 → 杆塔/区段 位置关联</summary>
      <table class="data-table">
        <thead>
          <tr><th>标桩编号</th><th>类型</th><th>位置描述</th><th>关联杆塔</th><th>关联区段</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, i) in data.postedPoleSegmentLinks" :key="i">
            <td>{{ item.markerId }}</td>
            <td>{{ item.postedRow['标桩类型'] ?? '—' }}</td>
            <td>{{ item.postedRow['位置描述'] ?? '—' }}</td>
            <td>{{ item.linkedPoles.join(', ') || '—' }}</td>
            <td>{{ item.linkedSegments.join(', ') || '—' }}</td>
          </tr>
          <tr v-if="!data.postedPoleSegmentLinks.length"><td colspan="5" class="empty-state">暂无标记数据</td></tr>
        </tbody>
      </table>
    </details>

    <!-- 12. 聚合总结 -->
    <details class="flow-section">
      <summary>异常汇总</summary>
      <div class="anomaly-summary">
        <div class="anomaly-item" v-for="item in anomalySummary" :key="item.label">
          <strong>{{ item.label }}</strong>
          <span>{{ item.count }} 条</span>
          <p class="page-desc">{{ item.detail }}</p>
        </div>
      </div>
    </details>

    <footer class="page-foot">
      <span>跨模块数据流共 11 条链路，横跨 12 个领域服务；杆塔归属按塔号索引检索</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { buildCrossModuleDashboard, type CrossModuleDashboard } from '@/domain/cross-module'
import {
  createReviewTodo,
  listEntries,
  lookupPoleAffiliations,
} from '@/api/local-service'
import { indexAffiliationsByPole, type AffiliationCandidate } from '@/domain/affiliation'

const route = useRoute()
const data = ref<CrossModuleDashboard>(buildCrossModuleDashboard())

// 归属检索：输入塔号后只计算该塔的候选，DOM 只渲染命中行，避免 杆塔数×区段数 的全量表格。
const poleKeyword = ref(String(route.query.pole ?? 'FT120-T'))
const appliedKeyword = ref(poleKeyword.value)
const actionMessage = ref('')
const actionOk = ref(true)

const affiliationTotal = computed(() => listEntries('affiliation').total)
const poleOptions = computed(() => [...indexAffiliationsByPole(listEntries('affiliation').items).keys()])

const affiliationResult = computed(() => lookupPoleAffiliations(appliedKeyword.value))

function applyPoleFilter() {
  appliedKeyword.value = poleKeyword.value.trim()
  actionMessage.value = ''
}

function resetPoleFilter() {
  poleKeyword.value = ''
  appliedKeyword.value = ''
  actionMessage.value = ''
}

watch(poleKeyword, (value) => {
  // 输入即筛：保证按塔号定位时首屏只出现该塔候选，匹配行停留在文档顶部区域。
  appliedKeyword.value = value.trim()
})

function createTodo(candidate: AffiliationCandidate) {
  const result = createReviewTodo({
    poleId: candidate.poleId,
    segmentId: candidate.segmentId,
    markerId: candidate.markerId,
  })
  actionOk.value = result.ok
  actionMessage.value = result.ok
    ? `${result.message}，可到「位置复核待办」工作台办理`
    : result.message
}

function refresh() {
  data.value = buildCrossModuleDashboard()
  actionMessage.value = ''
}

const totalLinks = computed(() => {
  let count = 0
  count += data.value.poleSegmentLinks.length
  count += data.value.otFaultTriggers.length
  count += data.value.faultRecoverChains.length
  count += data.value.spliceAttenuationLinks.length
  count += data.value.routeImpacts.length
  count += data.value.marginRouteAdvices.length
  count += data.value.planReportLinks.length
  count += data.value.reportTriggers.length
  count += data.value.colonyRouteSuggestions.length
  count += data.value.deviceCalibrationChecks.length
  count += data.value.postedPoleSegmentLinks.length
  return count
})

const totalTriggers = computed(() => {
  let count = 0
  count += data.value.otFaultTriggers.filter((t) => t.triggered).length
  count += data.value.faultRecoverChains.filter((c) => !c.faultCleared).length
  count += data.value.reportTriggers.filter((t) => t.triggersFault || t.triggersSpliceReview).length
  count += data.value.colonyRouteSuggestions.filter((s) => s.suggestReroute).length
  count += data.value.deviceCalibrationChecks.filter((c) => c.expired).length
  return count
})

const involvedModules = 12

const anomalySummary = computed(() => [
  { label: '衰减异常', count: data.value.otFaultTriggers.filter((t) => t.triggered).length, detail: '光时域测试衰减值超过阈值' },
  { label: '未清除故障', count: data.value.faultRecoverChains.filter((c) => !c.faultCleared).length, detail: '已定位故障但未完成抢修' },
  { label: '待报告计划', count: data.value.planReportLinks.filter((p) => !p.hasReport).length, detail: '巡线计划已确认但报告未提交' },
  { label: '校准过期', count: data.value.deviceCalibrationChecks.filter((c) => c.expired).length, detail: '仪器校准已超过365天' },
  { label: '鸟害高风险', count: data.value.colonyRouteSuggestions.filter((s) => s.suggestReroute).length, detail: '鸟粪等级≥3且防护不足' },
  { label: '熔接损耗超标', count: data.value.spliceAttenuationLinks.filter((s) => s.accumulatedLoss > 0.5).length, detail: '接头累积熔接损耗超过0.5dB' },
])

onMounted(() => {
  data.value = buildCrossModuleDashboard()
})
</script>

<style scoped>
.flow-section {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  margin-bottom: 12px;
  padding: 0;
}
.flow-section summary {
  padding: 12px 16px;
  cursor: pointer;
  font-weight: 600;
  font-size: 14px;
  background: #e6ede7;
  border-radius: 8px 8px 0 0;
  user-select: none;
}
.flow-section table {
  margin: 0;
  border-radius: 0;
}
.affiliation-toolbar {
  padding: 12px 16px;
}
.affiliation-toolbar .filter-bar {
  margin-bottom: 8px;
}
.invalid-row td {
  background: #fdecea;
}
.action-message {
  margin: 4px 0 8px;
  font-size: 13px;
}
.ok-text {
  color: #1a7f37;
}
.triggered-row td {
  background: #fff3cd;
}
.cleared-row td {
  background: #d4edda;
}
.impact-high { color: #dc3545; font-weight: bold; }
.impact-medium { color: #fd7e14; }
.impact-low { color: #28a745; }
.anomaly-summary {
  padding: 12px 16px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}
.anomaly-item {
  background: #fafbfc;
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
}
.anomaly-item strong {
  display: block;
  font-size: 13px;
}
.anomaly-item span {
  font-size: 20px;
  font-weight: 700;
}
.error-text {
  color: #b42318;
}
</style>
