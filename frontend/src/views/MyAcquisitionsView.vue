<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { acquisitionsApi } from '../api'
import { apiError } from '../api/client'
import type { Acquisition, Page } from '../types'
import SubNav from '../components/SubNav.vue'
import { ACQUISITION_STATUS_TEXT, fmtDateTime } from '../utils/format'

const status = ref('')
const page = ref(1)
const size = 10
const total = ref(0)
const items = ref<Acquisition[]>([])
const loading = ref(false)
const submitting = ref(false)
const form = reactive({ title: '', author: '', isbn: '', publisher: '', reason: '' })

async function load() {
  loading.value = true
  try {
    const { data } = await acquisitionsApi.my({
      status: status.value || undefined,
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

async function submit() {
  if (!form.title.trim() || !form.reason.trim()) {
    ElMessage.warning('请填写书名和荐购理由')
    return
  }
  submitting.value = true
  try {
    await acquisitionsApi.create({
      title: form.title.trim(),
      author: form.author.trim(),
      isbn: form.isbn.trim(),
      publisher: form.publisher.trim(),
      reason: form.reason.trim(),
    })
    ElMessage.success('荐购已提交，处理结果会发送到消息中心')
    Object.assign(form, { title: '', author: '', isbn: '', publisher: '', reason: '' })
    page.value = 1
    load()
  } catch (e) {
    ElMessage.error(apiError(e))
  } finally {
    submitting.value = false
  }
}

function statusType(a: Acquisition): 'primary' | 'success' | 'info' | 'danger' {
  if (a.status === 'purchased') return 'success'
  if (a.status === 'approved') return 'primary'
  if (a.status === 'rejected') return 'danger'
  return 'info'
}

function onStatusChange() {
  page.value = 1
  load()
}

onMounted(load)
</script>

<template>
  <div>
    <SubNav title="图书荐购">
      <template #actions>
        <el-select :model-value="status" style="width: 140px" @update:model-value="status = $event; onStatusChange()">
          <el-option label="全部" value="" />
          <el-option label="待处理" value="pending" />
          <el-option label="已采纳" value="approved" />
          <el-option label="已购入" value="purchased" />
          <el-option label="不予采购" value="rejected" />
        </el-select>
      </template>
    </SubNav>

    <section class="section-tight">
      <div class="container">
        <div style="background: #fff; border: 1px solid var(--c-hairline); border-radius: 18px; padding: 24px; margin-bottom: 24px">
          <h2 class="t-body-strong" style="margin: 0 0 8px">提交购书建议</h2>
          <p class="t-caption t-muted" style="margin: 0 0 20px">
            填写希望图书馆采购的图书信息，管理员处理后会通过消息中心反馈。
          </p>
          <el-form :model="form" label-width="76px">
            <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 20px">
              <el-form-item label="书名" required>
                <el-input v-model="form.title" maxlength="200" />
              </el-form-item>
              <el-form-item label="作者">
                <el-input v-model="form.author" maxlength="100" />
              </el-form-item>
              <el-form-item label="ISBN">
                <el-input v-model="form.isbn" maxlength="20" />
              </el-form-item>
              <el-form-item label="出版社">
                <el-input v-model="form.publisher" maxlength="100" />
              </el-form-item>
            </div>
            <el-form-item label="荐购理由" required>
              <el-input v-model="form.reason" type="textarea" :rows="3" maxlength="1000" show-word-limit />
            </el-form-item>
          </el-form>
          <div style="text-align: right">
            <el-button type="primary" :loading="submitting" @click="submit">提交荐购</el-button>
          </div>
        </div>

        <div v-loading="loading" style="background: #fff; border: 1px solid var(--c-hairline); border-radius: 18px; padding: 8px 24px 24px">
          <el-table :data="items" style="width: 100%">
            <el-table-column prop="title" label="书名" min-width="180" show-overflow-tooltip />
            <el-table-column label="关联馆藏" width="110">
              <template #default="{ row }">
                <router-link v-if="row.book" :to="{ name: 'book-detail', params: { id: row.bookId } }">
                  查看
                </router-link>
                <span v-else class="t-caption t-muted">—</span>
              </template>
            </el-table-column>
            <el-table-column prop="author" label="作者" width="130" show-overflow-tooltip />
            <el-table-column prop="isbn" label="ISBN" width="140" />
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
            <el-table-column prop="adminNote" label="处理备注" min-width="180" show-overflow-tooltip />
          </el-table>
          <div v-if="!items.length && !loading" class="empty-hint">暂无荐购记录。</div>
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
