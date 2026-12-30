<script setup lang="ts">
export interface Schema { name: string, tables: { name: string, kind: 'table' | 'view', rows: number | null }[] }
const { schemas, selected } = defineProps<{
  databaseId: string, title: string, subtitle: string, schemas: Schema[], loading: boolean
  selected: { schema: string, table: string } | null
}>()
defineEmits<{ select: [schema: string, table: string], refresh: [] }>()

const search = ref('')
const closed = ref(new Set<string>())
const visible = computed(() => {
  const term = search.value.trim().toLowerCase()
  if (!term) return schemas
  return schemas.map(s => ({ ...s, tables: s.tables.filter(t => t.name.toLowerCase().includes(term)) })).filter(s => s.tables.length)
})
const isOpen = (name: string) => search.value.trim() !== '' || !closed.value.has(name)
function toggle(name: string) {
  if (!closed.value.delete(name)) closed.value.add(name)
}
</script>

<template>
  <aside class="flex w-64 shrink-0 flex-col border-r border-default">
    <div class="flex items-center gap-2 px-4 py-3">
      <AppLogo />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">{{ title }}</p>
        <p class="truncate text-xs text-muted">{{ subtitle }}</p>
      </div>
      <UColorModeButton size="sm" />
    </div>
    <div class="flex gap-1 border-b border-default px-3 pb-3">
      <UInput v-model="search" icon="i-lucide-search" placeholder="Search..." size="sm" class="flex-1" />
      <UButton icon="i-lucide-refresh-cw" aria-label="Refresh tables" size="sm" color="neutral" variant="ghost" :loading="loading" @click="$emit('refresh')" />
    </div>

    <nav class="flex-1 overflow-y-auto p-2 text-sm" aria-label="Tables">
      <div v-for="schema in visible" :key="schema.name" class="mb-1">
        <button type="button" class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 font-medium hover:bg-elevated" :aria-expanded="isOpen(schema.name)" @click="toggle(schema.name)">
          <UIcon name="i-lucide-chevron-right" class="size-3.5 text-muted transition-transform" :class="isOpen(schema.name) && 'rotate-90'" />
          <UIcon name="i-lucide-folder" class="size-4 text-muted" />
          <span class="truncate">{{ schema.name }}</span>
        </button>
        <template v-if="isOpen(schema.name)">
          <button
            v-for="table in schema.tables" :key="table.name" type="button"
            class="ml-5 flex w-[calc(100%-1.25rem)] items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-elevated"
            :class="selected?.schema === schema.name && selected.table === table.name ? 'bg-primary/10 text-primary' : 'text-toned'"
            @click="$emit('select', schema.name, table.name)"
          >
            <UIcon :name="table.kind === 'view' ? 'i-lucide-eye' : 'i-lucide-table'" class="size-3.5 shrink-0" />
            <span class="flex-1 truncate">{{ table.name }}</span>
            <UBadge v-if="table.rows" size="sm" variant="subtle" class="px-1 py-0 text-[10px]" title="Approximate number of rows">
              {{ Intl.NumberFormat('en', { notation: 'compact' }).format(table.rows) }}
            </UBadge>
          </button>
          <p v-if="!schema.tables.length" class="ml-5 px-2 py-1 text-xs text-muted">No tables</p>
        </template>
      </div>
      <p v-if="!visible.length && !loading" class="p-2 text-sm text-muted">Nothing found</p>
    </nav>

    <div class="border-t border-default p-3">
      <UButton :to="`/databases/${databaseId}`" icon="i-lucide-arrow-left" label="Back to database" size="sm" color="neutral" variant="ghost" />
    </div>
  </aside>
</template>
