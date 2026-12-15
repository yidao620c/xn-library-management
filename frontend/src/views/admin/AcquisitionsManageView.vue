<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { acquisitionsApi, booksApi } from '../../api'
import { apiError } from '../../api/client'
import type { Acquisition, AcquisitionStatus, Book, Page } from '../../types'
import { ACQUISITION_STATUS_TEXT, fmtDateTime } from '../../utils/format'

const status = ref('pending')
const keyword = ref('')
const page = ref(1)
const size = 10
const total = ref(0)
const items = ref<Acquisition[]>([])
const books = ref<Book[]>([])
const loading = ref(false)
const dialogVisible = ref(false)
const current = ref<Acquisition | null>(null)
const form = reactive({ status: 'approved' as AcquisitionStatus, adminNote: '', bookId: null as number | null })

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
    const { data } = await acquisitionsApi.list({
      status: status.value || undefined,
      keyword: keyword.value || undefined,
      page: page.value,
      size,
    })
    const p: Page<Acquisition> = data
    items.value = p.items
    total.value = p.total
  } finally {
    loading.value = false
  }
}

function openHandle(a: Acquisition) {
  current.value = a
  Object.assign(form, {
    status: a.status === 'pending' ? 'approved' : a.status,
    adminNote: a.adminNote,
    bookId: a.bookId,
  })
  dialogVisible.value = true
}

async function submit() {
  if (!current.value) return
  try {
    await acquisitionsApi.updateStatus(current.value.id, {
      status: form.status,
      adminNote: form.adminNote.trim(),
      bookId: form.status === 'purchased' ? form.bookId : null,
    })
    ElMessage.success('荐购处理结果已保存并通知读者')
    dialogVisible.value = false
    load()
  } catch (e) {
    ElMessage.error(apiError(e))
  }
}

function statusType(a: Acquisition): 'primary' | 'success' | 'info' | 'danger' {
  if (a.status === 'purchased') return 'success'
  if (a.status === 'approved') return 'primary'
  if (a.status === 'rejected') return 'danger'
  return 'info'
}

onMounted(async () => {
  const { data } = await booksApi.list({ page: 1, size: 1000 })
  books.value = data.items
  load()
})
</script>

<template>
  <div>
    <div class="toolbar" style="margin-bottom: 20px">
      <el-input
        v-model="keyword"
        placeholder="搜索书名 / 作者 / ISBN / 读者"
        clearable
        style="width: 300px"
        @input="onKeyword"
        @clear="page = 1; load()"
      />
      <el-select v-model="status" style="width: 140px" @change="page = 1; load()">
        <el-option label="待处理" value="pending" />
        <el-option label="已采纳" value="approved" />
        <el-option label="已购入" value="purchased" />
        <el-option label="不予采购" value="rejected" />
        <el-option label="全部" value="" />
      </el-select>
      <div class="grow"></div>
      <span class="t-caption t-muted">共 {{ total }} 条荐购</span>
    </div>

    <div v-loading="loading" style="background: #fff; border: 1px solid var(--c-hairline); border-radius: 18px; padding: 8px 24px 24px">
      <el-table :data="items" style="width: 100%">
        <el-table-column label="读者" min-width="120">
          <template #default="{ row }">{{ row.user.nickname || row.user.username }}</template>
        </el-table-column>
        <el-table-column prop="title" label="荐购书名" min-width="180" show-overflow-tooltip />
        <el-table-column prop="author" label="作者" width="130" show-overflow-tooltip />
        <el-table-column prop="isbn" label="ISBN" width="140" />
        <el-table-column prop="reason" label="理由" min-width="220" show-overflow-tooltip />
        <el-table-column prop="createdAt" label="提交时间" width="150">
          <template #default="{ row }">{{ fmtDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag :type="statusType(row)" effect="light">
              {{ ACQUISITION_STATUS_TEXT[row.status] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }">
            <el-button text size="small" class="btn-utility" type="primary" @click="openHandle(row)">
              处理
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

    <el-dialog v-model="dialogVisible" :title="current ? `处理荐购：${current.title}` : ''" width="520px">
      <el-form :model="form" label-width="92px">
        <el-form-item label="处理结果">
          <el-radio-group v-model="form.status">
            <el-radio-button value="approved">采纳</el-radio-button>
            <el-radio-button value="purchased">已购入</el-radio-button>
            <el-radio-button value="rejected">不予采购</el-radio-button>
            <el-radio-button value="pending">退回待处理</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.status === 'purchased'" label="关联馆藏">
          <el-select v-model="form.bookId" filterable clearable placeholder="选择已编目图书" style="width: 100%">
            <el-option v-for="b in books" :key="b.id" :label="b.title" :value="b.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="处理备注">
          <el-input v-model="form.adminNote" type="textarea" :rows="3" maxlength="1000" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button class="btn-utility" @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submit">保存并通知</el-button>
      </template>
    </el-dialog>
  </div>
</template>
