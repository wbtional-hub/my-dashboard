<template>
  <div class="settings-page">
    <!-- 左侧：新增 + 列表 -->
    <aside class="sidebar">
      <h3>配置列表</h3>

      <!-- 新增配置 -->
      <div class="add-row">
        <input
          v-model="newKey"
          placeholder="配置名称"
        />
        <input
          v-model="newValue"
          placeholder="配置值"
        />
        <button type="button" @click="addSetting">新增</button>
      </div>

      <ul>
        <li
          v-for="itm in settings"
          :key="itm.setting_name"
          @click="select(itm.setting_name)"
          :class="{ active: itm.setting_name === selected }"
        >
          <!-- 优先显示名称注释，无则显示名称 -->
          {{ itm.setting_name_comment ? itm.setting_name_comment : itm.setting_name }}
        </li>
      </ul>
    </aside>

    <!-- 右侧：详情编辑 -->
    <section class="detail">
      <h3>配置详情</h3>

      <!-- 未选中时提示 -->
      <div v-if="!selected" class="placeholder">
        请从左侧选择一个配置项
      </div>

      <!-- 已选中显示表单 -->
      <form v-else @submit.prevent="save">
        <!-- 名称 -->
        <div class="row">
          <label>名称：</label>
          <input v-model="detail.setting_name" disabled />
        </div>
        <!-- 名称注释在第一 -->
        <div class="row">
          <label>名称注释：</label>
          <input v-model="detail.setting_name_comment" />
        </div>
        <!-- 值选择 单选，下方展示 -->
        <div class="row">
          <label>值：</label>
          <input v-model="detail.setting_value" />
        </div>
        <!-- 单选框从注释拆分选项 -->
        <div class="row" v-if="options.length">
          <label>可选值：</label>
          <div class="radio-group">
            <label v-for="opt in options" :key="opt.value" class="radio-item">
              <input
                type="radio"
                :value="opt.value"
                v-model="detail.setting_value"
              />
              {{ opt.label }}
            </label>
          </div>
        </div>
        <!-- 值注释 -->
        <div class="row">
          <label>值注释：</label>
          <input v-model="detail.setting_value_comment" />
        </div>
        <!-- 备注 -->
        <div class="row">
          <label>备注：</label>
          <textarea v-model="detail.remark"></textarea>
        </div>
        <!-- 更新时间 -->
        <div class="row">
          <label>更新时间：</label>
          <span>{{ detail.updated_at }}</span>
        </div>
        <button type="submit">保存</button>
            <!-- 新增：基于当前 detail 创建数据表 -->
            <button
              type="button"
              class="create-table-btn"
              :disabled="!detail.setting_value"
              @click="createTable"
            >
              新增数据表
            </button>
      </form>
    </section>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import axios from 'axios'

const settings = ref([])
const selected = ref('')
const detail   = ref({
  setting_name: '',
  setting_value: '',
  setting_name_comment: '',
  setting_value_comment: '',
  remark: '',
  updated_at: ''
})

// 新增输入
const newKey   = ref('')
const newValue = ref('')

// 根据 value_comment 拆分选项（分号、逗号、冒号容错）
const options = computed(() => {
  return (detail.value.setting_value_comment || '')
    .split(/;|，|,/)            // 切分
    .map(item => item.split(/:|：/)) // label:value
    .map(([label, value]) => ({
      label: label?.trim() || '',
      value: value?.trim() || ''
    }))
    .filter(o => o.label && o.value)
})

/** 加载列表 */
async function loadList() {
  try {
    const { data } = await axios.get('/api/settings')
    settings.value = data
    if (!selected.value && data.length) select(data[0].setting_name)
  } catch (err) {
    console.error(err)
  }
}

/** 选中 */
async function select(name) {
  selected.value = name
  try {
    const { data } = await axios.get(`/api/settings/${encodeURIComponent(name)}`)
    detail.value = data
  } catch (err) {
    console.error(err)
  }
}

/** 保存 */
async function save() {
  try {
    await axios.post(
      `/api/settings/${encodeURIComponent(detail.value.setting_name)}`,
      detail.value
    )
    alert('保存成功')
    await loadList()
  } catch (err) {
    console.error(err)
    alert('保存失败')
  }
}

/** 新增 */
async function addSetting() {
  if (!newKey.value.trim() || !newValue.value.trim()) {
    return alert('请输入名称和值')
  }
  try {
    await axios.post(
      `/api/settings/${encodeURIComponent(newKey.value)}`,
      { setting_value: newValue.value }
    )
    newKey.value = ''
    newValue.value = ''
    await loadList()
  } catch (err) {
    console.error(err)
    alert('新增失败')
  }
}
// ===== 新增开始 =====
/**
 * 基于当前 detail.setting_value(setting_value) 和
 * detail.setting_name_comment(setting_name_comment)
 * 来创建表
 */
async function createTable() {
  const tableName    = detail.value.setting_value?.trim()
  const tableComment = detail.value.setting_name_comment?.trim() || detail.value.setting_name

  if (!tableName) {
    return alert('当前没有可用的表名')
  }

  try {
    await axios.post('/api/settings/create-table', {
        tableName,
        comment: tableComment,
        remark: '数据表创建'
      })
    alert('表创建完成（如不存在）')
    await loadList()
  } catch (err) {
    console.error(err)
    alert(err.response?.data?.error || '创建失败')
  }
}


onMounted(loadList)
</script>

<style scoped>
.settings-page { display: flex; height: 100vh; font-family: sans-serif; }
.sidebar { width: 280px; border-right: 1px solid #ddd; padding: 12px; box-sizing: border-box; overflow-y: auto; }
.add-row { display: flex; margin-bottom: 12px; }
.add-row input { flex: 1; min-width: 0; padding: 6px 8px; margin-right: 6px; }
.add-row button { padding: 6px 12px; cursor: pointer; white-space: nowrap; }
.sidebar ul { list-style: none; padding: 0; margin: 0; }
.sidebar li { padding: 6px 8px; cursor: pointer; border-radius: 4px; }
.sidebar li.active { background: #e6f7ff; font-weight: bold; }
.detail { flex: 1; padding: 16px; box-sizing: border-box; }
.placeholder { color: #888; border: 1px dashed #ccc; padding: 8px; margin-bottom: 16px; }
.row { display: flex; align-items: center; margin-bottom: 12px; }
.row label { width: 100px; font-weight: bold; }
.row input, .row textarea { flex: 1; padding: 6px 8px; box-sizing: border-box; }
.row textarea { resize: vertical; min-height: 60px; }
.radio-group { display: flex; gap: 12px; }
.radio-item { display: flex; align-items: center; }
.radio-item input { margin-right: 4px; }
/* 加一点简单样式 */
.create-table {
  display: flex;
  gap: 6px;
  margin-bottom: 12px;
}
.create-table input {
  flex: 1;
  padding: 6px 8px;
}
.create-table button {
  padding: 6px 12px;
  cursor: pointer;
}
.create-table-btn {
  margin-left: 12px;
  background: #fff;
  border: 1px solid #f00;
  color: #f00;
  padding: 6px 12px;
  cursor: pointer;
}
.create-table-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
button[type="submit"] { padding: 6px 14px; cursor: pointer; }
</style>
