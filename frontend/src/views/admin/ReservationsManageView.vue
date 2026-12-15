<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { reservationsApi } from '../../api'
import { apiError } from '../../api/client'
import type { Page, Reservation } from '../../types'
import { RESERVATION_STATUS_TEXT, fmtDate, fmtDateTime } from '../../utils/format'

const status = ref('active')
const keyword = ref('')
const page = ref(1)
const size = 10
const total = ref(0)
const items = ref<Reservation[]>([])
const loading = ref(false)

let debounce: ReturnType<typeof setTimeout> | null = null
function onKeyword() {
  if (debounce) clearTimeout(debounce)
  debounce = setTimeout(() => {
    page.value = 1
    load()
  }, 300)
}

async function load() {
  loading.value = true
  try {
    const { data } = await reservationsApi.list({
      status: status.value || undefined,
      keyword: keyword.value || undefined,
      page: page.value,
      size,
    })
    const p: Page<Reservation> = data
    items.value = p.items
    total.value = p.total
  } finally {
    loading.value = false
  }
}

function statusType(r: Reservation): 'primary' | 'success' | 'info' | 'warning' | 'danger' {
  if (r.status === 'ready') return 'success'
  if (r.status === 'waiting') return 'primary'
  if (r.status === 'expired') return 'danger'
  if (r.status === 'cancelled') return 'info'
  return 'warning'
}

async function markReady(r: Reservation) {
  try {
    await ElMessageBox.confirm(
      `确认将《${r.book.title}》从书架取出并保留给 ${r.user.nickname || r.user.username} 吗？`,
      '预约到书',
      { type: 'info' },
    )
    await reservationsApi.ready(r.id)
    ElMessage.success('已通知读者取书')
    load()
  } catch (e) {
    if (e !== 'cancel') ElMessage.error(apiError(e))
  }
}

async function cancel(r: Reservation) {
  try {
    await ElMessageBox.confirm(`确定取消该预约吗？`, '取消预约', { type: 'warning' })
    await reservationsApi.cancel(r.id)
    ElMessage.success('预约已取消')
    load()
  } catch (e) {
    if (e !== 'cancel') ElMessage.error(apiError(e))
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="toolbar" style="margin-bottom: 20px">
      <el-input
        v-model="keyword"
        placeholder="搜索用户名 / 昵称 / 书名"
        clearable
        style="width: 260px"
        @input="onKeyword"
        @clear="page = 1; load()"
      />
      <el-select v-model="status" style="width: 150px" @change="page = 1; load()">
        <el-option label="进行中" value="active" />
        <el-option label="排队中" value="waiting" />
        <el-option label="可取书" value="ready" />
        <el-option label="已借出" value="borrowed" />
        <el-option label="保留期已过" value="expired" />
        <el-option label="已取消" value="cancelled" />
        <el-option label="全部" value="" />
      </el-select>
      <div class="grow"></div>
      <span class="t-caption t-muted">共 {{ total }} 条预约</span>
    </div>

    <div v-loading="loading" style="background: #fff; border: 1px solid var(--c-hairline); border-radius: 18px; padding: 8px 24px 24px">
      <el-table :data="items" style="width: 100%">
        <el-table-column label="读者" min-width="130">
          <template #default="{ row }">{{ row.user.nickname || row.user.username }}</template>
        </el-table-column>
        <el-table-column label="图书" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <router-link :to="{ name: 'book-detail', params: { id: row.bookId } }">
              {{ row.book.title }}
            </router-link>
          </template>
        </el-table-column>
        <el-table-column prop="createdAt" label="预约时间" width="150">
          <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="保留截止" width="120">
          <template #default="{ row }">{{ fmtDate(row.expiresAt) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <el-tag :type="statusType(row)" effect="light">
              {{ RESERVATION_STATUS_TEXT[row.status] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="row.status === 'waiting'"
              text
              size="small"
              class="btn-utility"
              type="primary"
              @click="markReady(row)"
            >
              置为可取
            </el-button>
            <el-button
              v-if="row.status === 'waiting' || row.status === 'ready'"
              text
              size="small"
              class="btn-utility"
              style="color: var(--c-danger)"
              @click="cancel(row)"
            >
              取消
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-model:current-page="page"
        :total="total"
        :page-size="size"
        layout="total, prev, pager, next"
        background
        style="margin-top: 24px"
        @current-change="load"
      />
    </div>
  </div>
</template>
