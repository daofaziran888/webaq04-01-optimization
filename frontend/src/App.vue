<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">光缆巡检记录</h1>
      <nav class="nav-list">
        <RouterLink v-for="item in navItems" :key="item.path" :to="item.path" class="nav-item">
          {{ item.label }}
        </RouterLink>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记光缆区段与杆塔信息，管理光时域测试与故障定位，生成巡线报告与统计。</span>
      </header>
      <RouterView :key="$route.path" />
    </main>
  </div>
</template>

<script setup lang="ts">
const navItems = [{ label: "运营概览", path: "/" }, { label: "跨模块数据流", path: "/cross-module" }, { label: "位置复核待办", path: "/review" }, { label: "光缆区段", path: "/segment" }, { label: "杆塔记录", path: "/pole" }, { label: "光时域测试", path: "/ot" }, { label: "接头记录", path: "/splice" }, { label: "路径变更", path: "/route" }, { label: "故障定位", path: "/fault" }, { label: "抢修记录", path: "/recover" }, { label: "余量记录", path: "/margin" }, { label: "仪器台账", path: "/device" }, { label: "现场照片", path: "/photo" }, { label: "鸟害记录", path: "/colony" }, { label: "标识标记", path: "/posted" }, { label: "巡线合同", path: "/contract" }, { label: "巡线安排", path: "/plan" }, { label: "巡线报告", path: "/report" }, { label: "资料归档", path: "/archive" }, { label: "统计数据", path: "/stats" }, { label: "巡线交接", path: "/handover" }, { label: "杆塔归属", path: "/affiliation" }]
</script>
