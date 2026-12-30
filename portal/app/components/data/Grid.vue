<script setup lang="ts">
/** One table's rows: filter, sort, page, select, and open in the side panel. */
const { base, table } = defineProps<{ base: string, table: DataTable }>()
const emit = defineEmits<{ changed: [] }>()
const toast = useToast()

interface Row { key: string[] | null, cells: (string | null)[] }
interface Page { rows: Row[], more: boolean, pageSize: number, total: number | null, approximate: boolean }

const OPS = [
  { value: 'contains', label: 'Contains' }, { value: 'eq', label: 'Equals (=)' }, { value: 'neq', label: 'Not equal (≠)' },
  { value: 'gt', label: 'Greater than (>)' }, { value: 'gte', label: 'At least (≥)' },
  { value: 'lt', label: 'Less than (<)' }, { value: 'lte', label: 'At most (≤)' },
  { value: 'null', label: 'Is NULL' }, { value: 'notnull', label: 'Is not NULL' },
]
const draft = reactive({ column: table.columns[0]?.name ?? '', op: 'contains', value: '' })
const needsValue = computed(() => !['null', 'notnull'].includes(draft.op))
const filter = ref<{ column: string, op: string, value: string } | null>(null)
const sort = ref<{ column: string, desc: boolean } | null>(null)
const page = ref(1)

const data = ref<Page>()
const error = ref('')
const loading = ref(false)
const selected = ref(new Map<string, string[]>())
const editable = computed(() => table.kind === 'table' && table.key.length > 0)
const idOf = (key: string[] | null) => JSON.stringify(key)

let latest = 0
async function load() {
  const request = ++latest
  loading.value = true
  try {
    const result = await $fetch<Page>(`${base}/rows`, { method: 'POST', body: { schema: table.schema, table: table.name, page: page.value, filter: filter.value, sort: sort.value } })
    if (request !== latest) return // a newer request is on its way
    if (!result.rows.length && page.value > 1) {
      page.value = 1
      return load()
    }
    data.value = result
    error.value = ''
    selected.value = new Map()
  }
  catch (err) { if (request === latest) error.value = apiError(err).message }
  finally { if (request === latest) loading.value = false }
}
onMounted(load)

function applyFilter() {
  filter.value = needsValue.value && !draft.value ? null : { ...draft }
  page.value = 1
  void load()
}
function clearFilter() {
  draft.value = ''
  draft.op = 'contains'
  applyFilter()
}
function sortBy(column: string) {
  if (sort.value?.column !== column) sort.value = { column, desc: false }
  else sort.value = sort.value.desc ? null : { column, desc: true }
  page.value = 1
  void load()
}
function go(step: number) {
  page.value += step
  void load()
}

const footer = computed(() => {
  if (!data.value) return ''
  const { rows, pageSize, total, approximate } = data.value
  if (!rows.length) return 'No rows'
  const first = (page.value - 1) * pageSize + 1
  const range = `Rows ${first}-${first + rows.length - 1}`
  if (total === null) return `Page ${page.value} - ${range}`
  return `Page ${page.value} of ${Math.max(page.value, Math.ceil(total / pageSize))} - ${range} of ${approximate ? 'about ' : ''}${total.toLocaleString()}`
})

// ---- Selecting and deleting ----
const allSelected = computed(() => {
  if (!selected.value.size) return false
  return selected.value.size === data.value?.rows.length ? true : 'indeterminate' as const
})
function toggle(row: Row) {
  const next = new Map(selected.value)
  if (!next.delete(idOf(row.key))) next.set(idOf(row.key), row.key!)
  selected.value = next
}
function toggleAll() {
  selected.value = selected.value.size ? new Map() : new Map(data.value!.rows.map(r => [idOf(r.key), r.key!]))
}

const deleting = ref<string[][]>([])
const confirmOpen = ref(false)
const deletePending = ref(false)
function askDelete(keys: string[][]) {
  deleting.value = keys
  confirmOpen.value = true
}
async function remove() {
  deletePending.value = true
  try {
    const { deleted } = await $fetch<{ deleted: number }>(`${base}/delete`, { method: 'POST', body: { schema: table.schema, table: table.name, keys: deleting.value } })
    toast.add({ title: `${deleted} ${deleted === 1 ? 'row' : 'rows'} deleted`, color: 'success' })
    panel.value = null
    emit('changed')
    await load()
  }
  catch (err) { toast.add({ title: 'Nothing was deleted', description: apiError(err).message, color: 'error' }) }
  finally {
    deletePending.value = false
    confirmOpen.value = false
  }
}

// ---- Side panel ----
const panel = ref<{ key: string[] | null } | null>(null)
async function saved() {
  panel.value = null
  emit('changed')
  await load()
}

// ---- Column widths ----
const widths = ref<Record<string, number>>({})
function resize(event: PointerEvent, name: string) {
  const start = event.clientX
  const width = widths.value[name] ?? 160
  const move = (e: PointerEvent) => { widths.value[name] = Math.max(60, width + e.clientX - start) }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true })
}
</script>

<template>
  <div class="flex min-h-0 flex-1">
    <div class="flex min-w-0 flex-1 flex-col">
      <form class="flex h-14 shrink-0 items-center gap-2 border-b border-default px-3" @submit.prevent="applyFilter">
        <UFieldGroup class="min-w-0 flex-1">
          <USelect v-model="draft.column" :items="table.columns.map(c => c.name)" aria-label="Filter column" size="sm" class="w-36" />
          <USelect v-model="draft.op" :items="OPS" aria-label="Filter type" size="sm" class="w-40" />
          <UInput v-model="draft.value" placeholder="Value" aria-label="Filter value" size="sm" class="min-w-0 flex-1" :disabled="!needsValue" />
          <UButton type="submit" icon="i-lucide-corner-down-left" aria-label="Apply filter" size="sm" color="neutral" variant="outline" />
        </UFieldGroup>
        <UButton v-if="filter" icon="i-lucide-filter-x" aria-label="Clear filter" size="sm" color="neutral" variant="ghost" @click="clearFilter" />
        <div v-if="selected.size" class="flex items-center gap-1 rounded-md bg-primary/10 pl-2 text-xs text-primary">
          {{ selected.size }} selected
          <UButton icon="i-lucide-trash-2" label="Delete selected" size="sm" color="error" variant="ghost" @click="askDelete([...selected.values()])" />
        </div>
        <UButton icon="i-lucide-refresh-cw" aria-label="Refresh rows" size="sm" color="neutral" variant="ghost" :loading="loading" @click="load" />
        <UButton v-if="table.kind === 'table'" icon="i-lucide-plus" label="Insert" size="sm" @click="panel = { key: null }" />
      </form>

      <UAlert v-if="error" color="error" variant="subtle" :description="error" class="m-3 w-auto shrink-0" />
      <p v-if="table.kind === 'table' && !table.key.length" class="border-b border-default px-4 py-2 text-xs text-muted">
        This table has no primary key, so rows can be added but not edited here. Use the SQL editor instead.
      </p>

      <div class="min-h-0 flex-1 overflow-auto">
        <table v-if="data" class="w-max min-w-full table-fixed border-separate border-spacing-0 text-left">
          <thead class="sticky top-0 z-10 bg-default">
            <tr class="text-sm text-muted">
              <th v-if="editable" class="w-10 border-b border-default pl-3">
                <UCheckbox :model-value="allSelected" aria-label="Select all visible rows" :disabled="!data.rows.length" @update:model-value="toggleAll" />
              </th>
              <th
                v-for="column in table.columns" :key="column.name" class="relative border-b border-default px-3 py-2.5 font-medium"
                :style="{ width: `${widths[column.name] ?? 160}px` }" :aria-sort="sort?.column === column.name ? (sort.desc ? 'descending' : 'ascending') : undefined"
              >
                <button type="button" class="flex w-full items-center gap-1 hover:text-default" :title="column.type" @click="sortBy(column.name)">
                  <span class="truncate">{{ column.name }}</span>
                  <UIcon v-if="sort?.column === column.name" :name="sort.desc ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'" class="size-3.5 shrink-0" />
                </button>
                <span class="absolute inset-y-2 right-0 w-1.5 cursor-col-resize border-r border-default hover:border-primary" @pointerdown.prevent="resize($event, column.name)" />
              </th>
              <th class="border-b border-default" />
            </tr>
          </thead>
          <tbody class="font-mono text-xs">
            <tr
              v-for="(row, i) in data.rows" :key="row.key ? idOf(row.key) : i" class="hover:bg-elevated/50"
              :class="[row.key && 'cursor-pointer', row.key && (selected.has(idOf(row.key)) || (panel?.key && idOf(panel.key) === idOf(row.key))) && 'bg-primary/10']"
              @click="row.key && (panel = { key: row.key })"
            >
              <td v-if="editable" class="border-b border-default pl-3" @click.stop>
                <UCheckbox :model-value="selected.has(idOf(row.key))" aria-label="Select row" @update:model-value="toggle(row)" />
              </td>
              <td v-for="(cell, c) in row.cells" :key="c" class="truncate border-b border-default px-3 py-2" :title="cell ?? undefined">
                <span v-if="cell === null" class="italic text-dimmed">NULL</span>
                <template v-else>{{ cell }}</template>
              </td>
              <td class="border-b border-default" />
            </tr>
          </tbody>
        </table>
        <p v-if="data && !data.rows.length" class="p-8 text-center text-sm text-muted">{{ filter ? 'No rows match this filter' : 'This table is empty' }}</p>
      </div>

      <footer class="flex h-12 shrink-0 items-center justify-between border-t border-default px-3 text-xs text-muted">
        <UButton icon="i-lucide-chevron-left" aria-label="Previous page" size="sm" variant="ghost" :disabled="page === 1 || loading" @click="go(-1)" />
        <span>{{ footer }}</span>
        <UButton icon="i-lucide-chevron-right" aria-label="Next page" size="sm" variant="ghost" :disabled="!data?.more || loading" @click="go(1)" />
      </footer>
    </div>

    <DataRowPanel v-if="panel" :key="idOf(panel.key)" :base="base" :table="table" :row-key="panel.key" @close="panel = null" @saved="saved" @remove="askDelete([$event])" />

    <UModal v-model:open="confirmOpen" :title="`Delete ${deleting.length} ${deleting.length === 1 ? 'row' : 'rows'}?`" description="This cannot be undone.">
      <template #footer>
        <UButton label="Cancel" color="neutral" variant="outline" @click="confirmOpen = false" />
        <UButton label="Delete" color="error" :loading="deletePending" @click="remove" />
      </template>
    </UModal>
  </div>
</template>
