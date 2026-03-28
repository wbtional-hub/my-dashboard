import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import axios from 'axios'

/** ======= 状态 ======= */
export const stocks = ref([])
export const sectors = ref([])             // [{ name: '金融' }, ...]
export const selectedStock = ref(null)
export const selectedSector = ref('')
export const filter = ref('')
export const form = reactive({ stock_code: '', stock_name: '', sectors: '' })

/** ======= 壳：与 BigScreen 保持一致 ======= */
export const isMobile = ref(false)
export const mobileSidebarOpen = ref(false)
export const collapsed = ref(false)
export const sidebarRef = ref(null)

function updateIsMobile () {
  // 与参考页一致的断点
  isMobile.value = window.matchMedia('(max-width: 992px)').matches
}
onMounted(() => {
  updateIsMobile()
  window.addEventListener('resize', updateIsMobile, { passive: true })
})
onBeforeUnmount(() => window.removeEventListener('resize', updateIsMobile))

export function openDrawer () { mobileSidebarOpen.value = true }
export function closeDrawer () { mobileSidebarOpen.value = false }

// 抽屉时锁定背景滚动
watch(mobileSidebarOpen, v => { document.body.style.overflow = v ? 'hidden' : '' })

/** ======= 数据加载 ======= */
export async function loadData () {
  try {
    const [secRes, stkRes] = await Promise.all([
      axios.get('/api/sectors'),
      axios.get('/api/stocksSet')
    ])
    const secs = Array.isArray(secRes.data) ? secRes.data : []
    sectors.value = secs
      .map(s => (typeof s === 'string' ? { name: s } : (s && s.name ? { name: s.name } : null)))
      .filter(Boolean)

    if (Array.isArray(stkRes.data)) stocks.value = stkRes.data
  } catch (err) {
    console.error('加载数据失败:', err)
  }
}

/** ======= 过滤 ======= */
const SPLIT = /[;,，；\s]+/
export const filteredStocks = computed(() => {
  let list = stocks.value
  if (selectedSector.value) {
    list = list.filter(s => {
      const sectorStr = (s.sectors || '').toString()
      if (!sectorStr) return false
      const arr = sectorStr.split(SPLIT).filter(Boolean)
      return arr.includes(selectedSector.value)
    })
  }
  const kw = filter.value.trim().toLowerCase()
  if (kw) {
    list = list.filter(s =>
      String(s.stock_code || '').toLowerCase().includes(kw) ||
      String(s.stock_name || '').toLowerCase().includes(kw)
    )
  }
  return list
})
export function reloadFilter () { /* 可加节流 */ }

/** ======= 选择/重置 ======= */
export function selectStock (s) {
  selectedStock.value = s
  form.stock_code = s.stock_code
  form.stock_name = s.stock_name
  form.sectors = s.sectors
  if (isMobile.value) closeDrawer()
}
export function resetForm () {
  selectedStock.value = null
  form.stock_code = ''
  form.stock_name = ''
  form.sectors = ''
}

/** ======= 提交（新增/保存 upsert） ======= */
export async function onSubmit () {
  if (!form.stock_code || !form.stock_name || !form.sectors) return alert('请填写完整信息')

  const pure = String(form.stock_code).replace(/^(sh|sz)/i, '')
  if (!/^\d{6}$/.test(pure)) return alert('代码应为6位数字')

  const payload = {
    stock_code: pure.startsWith('6') ? `sh${pure}` : `sz${pure}`,
    stock_name: form.stock_name,
    sectors: form.sectors
  }
  try {
    await axios.post('/api/stocksSet', payload)
    alert(selectedStock.value ? '更新成功' : '新增成功')
    await loadData()
    resetForm()
  } catch (err) {
    console.error('操作失败:', err)
    alert('操作失败')
  }
}

/** ======= 删除 ======= */
export async function deleteStock () {
  if (!selectedStock.value) return
  if (!confirm('确认删除？')) return
  try {
    await axios.delete(`/api/stocksSet/${selectedStock.value.id}`)
    alert('删除成功')
    await loadData()
    resetForm()
  } catch (err) {
    console.error('删除失败:', err)
    alert('删除失败')
  }
}

/** ======= 批量导入/模板 ======= */
export async function handleFile (e) {
  const file = e.target.files?.[0]
  if (!file) return
  try {
    const { default: ExcelJS } = await import('exceljs')
    const buffer = await file.arrayBuffer()
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(buffer)
    const ws = workbook.worksheets[0]
    const rows = []
    ws.eachRow((row, i) => {
      if (i > 1) {
        const [, code, name, secs] = row.values
        rows.push({ stock_code: code, stock_name: name, sectors: secs })
      }
    })
    const valid = rows.filter(r => /^\d{6}$/.test(String(r.stock_code)) && r.stock_name && r.sectors)
    if (!valid.length) return alert('无有效数据')
    const { data } = await axios.post('/api/stocksSet/import', { stocks: valid })
    alert(`导入完成：新增 ${data.inserted} 条，跳过 ${data.skipped} 条`)
    await loadData()
  } catch (err) {
    console.error('导入失败:', err)
    alert('导入失败')
  } finally {
    if (e.target) e.target.value = ''
  }
}

export async function downloadTemplate () {
  try {
    const { default: ExcelJS } = await import('exceljs')
    const wb = new ExcelJS.Workbook()
    const sheet = wb.addWorksheet('模板')
    sheet.addRow(['stock_code', 'stock_name', 'sectors'])
    const buffer = await wb.xlsx.writeBuffer()
    const blob = new Blob([buffer], { type: 'application/octet-stream' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'stocks_template.xlsx'
    a.click()
    URL.revokeObjectURL(a.href)
  } catch (err) {
    console.error('生成模板失败:', err)
    alert('生成模板失败')
  }
}
