<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { reservationsApi } from '../api'
import { apiError } from '../api/client'
import type { Page, Reservation } from '../types'
import CoverImage from '../components/CoverImage.vue'
import SubNav from '../components/SubNav.vue'
import { RESERVATION_STATUS_TEXT, fmtDate, fmtDateTime } from '../utils/format'

const status = ref('active')
const page = ref(1)
const size = 10
const total = ref(0)
const items = ref<Reservation[]>([])
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    const { data } = await reservationsApi.my({
      status: status.value || undefined,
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

async function cancel(r: Reservation) {
  try {
    await ElMessageBox.confirm(`确定取消预约《${r.book.title}》吗？`, '取消预约', { type: 'warning' })
    await reservationsApi.cancel(r.id)
    ElMessage.success('预约已取消')
    load()
  } catch (e) {
    if (e !== 'cancel') ElMessage.error(apiError(e))
  }
}

function onStatusChange() {
  page.value = 1
  load()
}

onMounted(load)
</script>

<template>
  <div>
    <SubNav title="我的预约">
      <template #actions>
        <el-select :model-value="status" style="width: 160px" @update:model-value="status = $event; onStatusChange()">
          <el-option label="进行中" value="active" />
          <el-option label="排队中" value="waiting" />
          <el-option label="可取书" value="ready" />
          <el-option label="已借出" value="borrowed" />
          <el-option label="保留期已过" value="expired" />
          <el-option label="已取消" value="cancelled" />
          <el-option label="全部" value="" />
        </el-select>
      </template>
    </SubNav>

    <section class="section-tight">
      <div class="container">
        <div v-loading="loading" style="background: #fff; border: 1px solid var(--c-hairline); border-radius: 18px; padding: 8px 24px 24px">
          <el-table :data="items" style="width: 100%">
            <el-table-column label="图书" min-width="280">
              <template #default="{ row }">
                <div class="toolbar" style="gap: 12px">
                  <div style="width: 44px; flex-shrink: 0">
                    <CoverImage :cover="row.book.cover" :title="row.book.title" :radius="8" />
                  </div>
                  <router-link :to="{ name: 'book-detail', params: { id: row.bookId } }">
                    {{ row.book.title }}
                  </router-link>
                </div>
              </template>
            </el-table-column>
            <el-table-column prop="createdAt" label="预约时间" width="150">
              <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
            </el-table-column>
            <el-table-column label="可取时间" width="150">
              <template #default="{ row }">{{ fmtDateTime(row.readyAt) }}</template>
            </el-table-column>
            <el-table-column label="保留截止" width="130">
              <template #default="{ row }">
                <span :style="row.status === 'ready' ? 'color: var(--c-primary)' : ''">
                  {{ fmtDate(row.expiresAt) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="130">
              <template #default="{ row }">
                <el-tag :type="statusType(row)" effect="light">
                  {{ RESERVATION_STATUS_TEXT[row.status] }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="100" fixed="right">
              <template #default="{ row }">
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
                <span v-else class="t-caption t-muted">—</span>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="!items.length && !loading" class="empty-hint">
            暂无预约。图书全部借出时，可以在详情页加入预约队列。
          </div>
          <el-pagination
            v-model:current-page="page"
            :total="total"
            :page-size="size"
            layout="prev, pager, next"
            background
            hide-on-single-page
            style="margin-top: 24px"
            @current-change="load"
          />
        </div>
      </div>
    </section>
  </div>
</template>
