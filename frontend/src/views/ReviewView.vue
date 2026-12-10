<template>
  <section class="page" data-module="review">
    <header class="page-head">
      <div>
        <h2>位置复核待办</h2>
        <p class="page-desc">
          归属冲突的位置核查：现场测量可暂存，原归属撤回后仍可查看测量与替代来源；
          已失效归属不能支撑新确认，确认按待办幂等，两人同时提交只生效一次。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" type="button" data-testid="refresh-board" @click="reload">刷新待办</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">待复核</span>
        <strong class="stat-value" data-testid="count-pending-review">{{ countByStage('待复核') }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待查证（已交回登记人）</span>
        <strong class="stat-value" data-testid="count-pending-verify">{{ countByStage('待查证') }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">已完成</span>
        <strong class="stat-value" data-testid="count-closed">{{ countByStage('已完成') }}</strong>
      </article>
    </div>

    <form class="filter-bar" @submit.prevent>
      <label class="filter-item">
        <span>办理阶段</span>
        <select v-model="stageFilter" data-testid="stage-filter">
          <option value="">全部</option>
          <option value="待复核">待复核</option>
          <option value="待查证">待查证</option>
          <option value="已完成">已完成</option>
        </select>
      </label>
      <label class="filter-item">
        <span>杆塔编号</span>
        <input v-model="poleFilter" data-testid="review-pole-filter" placeholder="按塔号筛选" />
      </label>
    </form>

    <div class="review-layout">
      <!-- 待办队列 -->
      <div class="table-scroll review-queue">
        <table class="data-table">
          <thead>
            <tr><th>待办编号</th><th>杆塔</th><th>区段</th><th>标桩</th><th>阶段</th><th>办理人</th></tr>
          </thead>
          <tbody>
            <tr
              v-for="item in filteredBoard"
              :key="String(item.todo.id)"
              :data-testid="`review-row-${item.todo.id}`"
              :class="{ selected: selectedId === Number(item.todo.id) }"
              @click="selectTodo(Number(item.todo.id))"
            >
              <td>{{ item.todo['待办编号'] }}</td>
              <td>{{ item.todo['杆塔编号'] }}</td>
              <td>{{ item.todo['区段编号'] }}</td>
              <td>{{ item.todo['标桩编号'] }}</td>
              <td :data-testid="`stage-${item.todo.id}`">{{ item.todo.status }}</td>
              <td>{{ item.todo['负责人'] || '—' }}</td>
            </tr>
            <tr v-if="!filteredBoard.length">
              <td colspan="6" class="empty-state">当前条件下没有待办</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 待办详情与办理 -->
      <div v-if="selected" class="review-detail" data-testid="review-detail">
        <h3>{{ selected.todo['待办编号'] }} · {{ selected.todo.status }}</h3>
        <dl class="target-grid">
          <dt>杆塔编号</dt><dd data-testid="detail-pole">{{ selected.todo['杆塔编号'] }}</dd>
          <dt>区段编号</dt><dd data-testid="detail-segment">{{ selected.todo['区段编号'] }}</dd>
          <dt>标桩编号</dt><dd data-testid="detail-marker">{{ selected.todo['标桩编号'] }}</dd>
          <dt>登记人</dt><dd>{{ selected.todo['登记人'] || '—' }}</dd>
          <dt>核查员</dt><dd>{{ selected.todo['核查员'] || '—' }}</dd>
        </dl>

        <div class="cross-links">
          <RouterLink
            class="btn"
            :to="`/cross-module?pole=${encodeURIComponent(String(selected.todo['杆塔编号']))}`"
            data-testid="open-cross-module"
          >在杆塔归属面板核对</RouterLink>
          <RouterLink
            class="btn"
            :to="postedLink"
            data-testid="open-posted"
          >在标识标记工作台核对</RouterLink>
        </div>

        <!-- 当前归属有效性 -->
        <section class="candidate-block">
          <h4>待办指向归属的实时状态</h4>
          <p v-if="selected.currentCandidate" :class="selected.currentCandidate.valid ? 'ok-text' : 'error-text'" data-testid="current-candidate-status">
            区段 {{ selected.currentCandidate.segmentId }} / 桩 {{ selected.currentCandidate.markerId }}
            （来源登记 {{ selected.currentCandidate.affiliationRow['登记编号'] }}）：
            {{ selected.currentCandidate.valid ? '仍有效，可支撑确认' : `已失效 — ${selected.currentCandidate.invalidReason}` }}
          </p>
          <p v-else class="error-text" data-testid="current-candidate-status">
            待办指向的归属登记已不存在，不能据此确认，请选择下方有效候选或交回查证。
          </p>
        </section>

        <!-- 替代候选与溯源 -->
        <section class="candidate-block">
          <h4>替代有效候选（原归属失效时补入）</h4>
          <table v-if="selected.replacementCandidates.length" class="data-table compact">
            <thead><tr><th>区段</th><th>标桩</th><th>来源登记</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="candidate in selected.replacementCandidates" :key="String(candidate.affiliationRow.id)">
                <td>{{ candidate.segmentId }}</td>
                <td>{{ candidate.markerId }}</td>
                <td :data-testid="`replacement-source-${candidate.affiliationRow.id}`">
                  {{ candidate.affiliationRow['登记编号'] }}
                </td>
                <td>
                  <button class="link" type="button" @click="adopt(candidate)">采用此候选</button>
                  <button class="link" type="button" @click="trace(candidate)">查来源记录</button>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="page-desc">该塔暂无其他有效归属候选。</p>
        </section>

        <!-- 现场测量：交回后仍保留，完成后封存 -->
        <section class="candidate-block">
          <h4>现场测量</h4>
          <textarea
            v-model="measurementDraft"
            data-testid="measurement-input"
            rows="3"
            :disabled="isClosedTodo"
            placeholder="录入现场测量到的塔号、区段编号、标桩编号或位置描述"
          ></textarea>
          <div class="page-actions">
            <button class="btn" type="button" data-testid="save-measurement" :disabled="isClosedTodo" @click="saveMeasurement">
              暂存测量
            </button>
            <span class="page-desc">已保存：{{ selected.todo['现场测量'] ? '有' : '无' }}</span>
          </div>
        </section>

        <!-- 确认采用的塔/区段/桩 -->
        <section class="candidate-block">
          <h4>本次确认采用</h4>
          <div class="adopt-grid">
            <label><span>杆塔</span><input v-model="adoptForm.poleId" data-testid="adopt-pole" /></label>
            <label><span>区段</span><input v-model="adoptForm.segmentId" data-testid="adopt-segment" /></label>
            <label><span>标桩</span><input v-model="adoptForm.markerId" data-testid="adopt-marker" /></label>
          </div>
        </section>

        <div v-if="message" class="action-message" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="review-message">
          {{ message }}
        </div>

        <div class="page-actions" v-if="!isClosedTodo">
          <button class="btn" type="button" data-testid="return-verify" :disabled="!canReturn" @click="returnForVerify">
            交回原登记人重新查证
          </button>
          <button class="btn primary" type="button" data-testid="confirm-location" @click="confirmLocation">
            确认位置
          </button>
        </div>
        <p v-else class="ok-text" data-testid="closed-hint">
          待办已完成，确认仅生效一次；测量与结论已封存。
        </p>
      </div>
      <div v-else class="review-detail empty-detail">
        <p class="empty-state">从左侧选择一笔待办开始办理</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  isClosed,
} from '@/domain/review'
import {
  confirmReviewLocation,
  loadReviewBoard,
  returnReviewForVerification,
  saveReviewMeasurement,
  traceReplacementSource,
  type ReviewBoardItem,
} from '@/api/local-service'
import type { AffiliationCandidate } from '@/domain/affiliation'

const route = useRoute()
const board = ref<ReviewBoardItem[]>([])
const stageFilter = ref('')
const poleFilter = ref('')
const selectedId = ref<number | null>(route.query.id ? Number(route.query.id) : null)
const measurementDraft = ref('')
const adoptForm = ref({ poleId: '', segmentId: '', markerId: '' })
const message = ref('')
const messageOk = ref(true)

const filteredBoard = computed(() =>
  board.value.filter((item) => {
    const stageOk = !stageFilter.value || item.todo.status === stageFilter.value
    const poleOk = !poleFilter.value.trim() ||
      String(item.todo['杆塔编号'] ?? '').includes(poleFilter.value.trim())
    return stageOk && poleOk
  }),
)

const selected = computed(() =>
  selectedId.value === null ? undefined : board.value.find((item) => Number(item.todo.id) === selectedId.value),
)

const isClosedTodo = computed(() => (selected.value ? isClosed(selected.value.todo) : false))
const canReturn = computed(() => (selected.value ? selected.value.todo.status === '待复核' : false))

const postedLink = computed(() => {
  if (!selected.value) return '/posted'
  const todo = selected.value.todo
  return `/posted?pole=${encodeURIComponent(String(todo['杆塔编号']))}` +
    `&segment=${encodeURIComponent(String(todo['区段编号']))}` +
    `&marker=${encodeURIComponent(String(todo['标桩编号']))}`
})

function countByStage(stage: string): number {
  return board.value.filter((item) => item.todo.status === stage).length
}

function selectTodo(id: number) {
  selectedId.value = id
  message.value = ''
}

function syncDraft() {
  if (!selected.value) return
  measurementDraft.value = String(selected.value.todo['现场测量'] ?? '')
  adoptForm.value = {
    poleId: String(selected.value.todo['杆塔编号'] ?? ''),
    segmentId: String(selected.value.todo['区段编号'] ?? ''),
    markerId: String(selected.value.todo['标桩编号'] ?? ''),
  }
}

watch(selected, syncDraft)

function adopt(candidate: AffiliationCandidate) {
  adoptForm.value = {
    poleId: candidate.poleId,
    segmentId: candidate.segmentId,
    markerId: candidate.markerId,
  }
  message.value = `已选择替代候选，来源登记 ${candidate.affiliationRow['登记编号']}，确认后将记录到待办`
  messageOk.value = true
}

function trace(candidate: AffiliationCandidate) {
  if (!selected.value) return
  const result = traceReplacementSource(Number(selected.value.todo.id))
  if ('ok' in result && result.ok === false) {
    message.value = result.message
    messageOk.value = false
    return
  }
  if ('sourceRecordNo' in result) {
    message.value = result.sourceRecordNo
      ? `替代区段 ${result.segmentId} / 桩 ${result.markerId} 依据归属登记 ${result.sourceRecordNo} 补入`
      : '当前待办尚未记录替代来源，采用替代候选并确认后会写入来源登记编号'
    messageOk.value = true
  }
}

function saveMeasurement() {
  if (selectedId.value === null) return
  const result = saveReviewMeasurement(selectedId.value, measurementDraft.value)
  message.value = result.message
  messageOk.value = result.ok
  if (result.ok) reload()
}

function returnForVerify() {
  if (selectedId.value === null) return
  const result = returnReviewForVerification(selectedId.value, '现场测量与原归属存在冲突，请重新查证')
  message.value = result.message
  messageOk.value = result.ok
  if (result.ok) reload()
}

function confirmLocation() {
  if (selectedId.value === null) return
  const result = confirmReviewLocation({
    id: selectedId.value,
    poleId: adoptForm.value.poleId,
    segmentId: adoptForm.value.segmentId,
    markerId: adoptForm.value.markerId,
  })
  message.value = result.message
  messageOk.value = result.ok
  if (result.ok) reload()
}

function reload() {
  board.value = loadReviewBoard()
  if (selectedId.value !== null && !board.value.some((item) => Number(item.todo.id) === selectedId.value)) {
    selectedId.value = null
  }
}

onMounted(() => {
  reload()
  if (selected.value) syncDraft()
})
</script>

<style scoped>
.review-layout {
  display: grid;
  grid-template-columns: minmax(360px, 1fr) minmax(380px, 1.1fr);
  gap: 12px;
  align-items: start;
}
.review-queue tr {
  cursor: pointer;
}
.review-queue tr.selected td {
  background: #e8f0fe;
}
.review-detail {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
}
.empty-detail {
  display: grid;
  place-items: center;
  min-height: 200px;
}
.target-grid {
  display: grid;
  grid-template-columns: 90px 1fr 90px 1fr;
  gap: 6px 10px;
  margin: 8px 0;
  font-size: 13px;
}
.target-grid dt {
  color: var(--muted);
}
.target-grid dd {
  margin: 0;
  font-weight: 600;
}
.candidate-block {
  border-top: 1px solid var(--border);
  padding-top: 10px;
  margin-top: 10px;
}
.candidate-block h4 {
  margin: 0 0 8px;
  font-size: 13px;
}
.compact th,
.compact td {
  padding: 6px 8px;
  font-size: 12px;
}
.cross-links {
  display: flex;
  gap: 8px;
  margin: 8px 0;
}
.adopt-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.adopt-grid label span {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 4px;
}
.adopt-grid input,
textarea {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px;
  font-size: 13px;
}
.action-message {
  margin: 8px 0;
  font-size: 13px;
}
.ok-text {
  color: #1a7f37;
}
.error-text {
  color: #b42318;
}
</style>
