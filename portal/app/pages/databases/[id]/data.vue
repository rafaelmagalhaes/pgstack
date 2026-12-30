<script setup lang="ts">
import type { Schema } from '~/components/data/Sidebar.vue'

definePageMeta({ layout: false })
const route = useRoute()
const id = route.params.id as string
const base = `/api/databases/${id}/data`

// What is open lives in the address, so reload, back and bookmarks work.
const text = (value: unknown) => typeof value === 'string' ? value : ''
const selected = computed(() => route.query.table ? { schema: text(route.query.schema), table: text(route.query.table) } : null)
const view = computed(() => ['sql', 'structure'].includes(text(route.query.view)) ? text(route.query.view) : 'data')
const show = (query: Record<string, string>) => navigateTo({ query: { ...(selected.value ?? {}), ...query } })

const { data: db } = await useFetch(`/api/databases/${id}`, { getCachedData: () => undefined })
const { data: schemas, error, status, refresh } = await useFetch<Schema[]>(base, { getCachedData: () => undefined, default: () => [] })
useHead({ title: () => db.value ? `${db.value.container} data` : 'Data' })

const table = ref<DataTable>()
const tableError = ref('')
async function loadTable() {
  const wanted = selected.value
  tableError.value = ''
  if (!wanted) return void (table.value = undefined)
  try {
    const result = await $fetch<DataTable>(`${base}/table`, { query: wanted })
    if (selected.value?.schema === wanted.schema && selected.value.table === wanted.table) table.value = result
  }
  catch (err) {
    table.value = undefined
    tableError.value = apiError(err).message
  }
}
watch(() => `${route.query.schema}\0${route.query.table}`, loadTable, { immediate: true })
// SQL may have changed any table, so look again when leaving the editor.
watch(view, (_now, before) => { if (before === 'sql') void loadTable() })

const sidebar = ref(true)
const heading = computed(() => view.value === 'sql' ? 'SQL Editor' : selected.value ? `${selected.value.schema}.${selected.value.table}` : 'Select a table')
</script>

<template>
  <div class="flex h-screen overflow-hidden">
    <DataSidebar
      v-if="sidebar" :database-id="id" :title="db ? `${db.project} / ${db.name}` : 'Database'" :subtitle="db?.container ?? ''"
      :schemas="schemas" :loading="status === 'pending'" :selected="selected"
      @select="(schema, name) => navigateTo({ query: { schema, table: name, ...(view === 'structure' ? { view } : {}) } })" @refresh="refresh()"
    />
    <main class="flex min-w-0 flex-1 flex-col">
      <header class="flex h-16 shrink-0 items-center gap-2 border-b border-default px-4">
        <UButton icon="i-lucide-panel-left" aria-label="Toggle left panel" size="sm" color="neutral" variant="ghost" @click="sidebar = !sidebar" />
        <h1 class="min-w-0 flex-1 truncate font-medium">{{ heading }}</h1>
        <UButton v-if="view === 'sql'" icon="i-lucide-x" label="Close" size="sm" variant="ghost" @click="show({})" />
        <template v-else>
          <UButton icon="i-lucide-terminal" label="SQL" size="sm" color="neutral" variant="ghost" @click="show({ view: 'sql' })" />
          <div v-if="selected" class="flex rounded-lg bg-elevated p-0.5">
            <UButton icon="i-lucide-table" label="Data" size="sm" :color="view === 'data' ? 'primary' : 'neutral'" :variant="view === 'data' ? 'solid' : 'ghost'" @click="show({})" />
            <UButton icon="i-lucide-columns-3" label="Structure" size="sm" :color="view === 'structure' ? 'primary' : 'neutral'" :variant="view === 'structure' ? 'solid' : 'ghost'" @click="show({ view: 'structure' })" />
          </div>
        </template>
      </header>

      <UAlert v-if="error || tableError" color="error" variant="subtle" class="m-4 w-auto" :description="error ? apiError(error).message : tableError" />
      <DataSqlEditor v-if="view === 'sql'" :base="base" :database-id="id" @ran="refresh()" />
      <template v-else-if="table">
        <DataStructure v-if="view === 'structure'" :table="table" />
        <DataGrid v-else :key="`${table.schema}.${table.name}`" :base="base" :table="table" @changed="refresh()" />
      </template>
      <div v-else-if="!selected && !error" class="flex flex-1 flex-col items-center justify-center gap-3 text-muted">
        <UIcon name="i-lucide-table" class="size-10 text-dimmed" />
        Select a table from the left panel
      </div>
    </main>
  </div>
</template>
