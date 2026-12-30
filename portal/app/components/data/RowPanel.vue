<script setup lang="ts">
/** The right-hand panel: a new row, or one existing row to view and edit. */
const { base, table, rowKey } = defineProps<{ base: string, table: DataTable, rowKey: string[] | null }>()
const emit = defineEmits<{ close: [], saved: [], remove: [key: string[]] }>()
const toast = useToast()

const editable = computed(() => table.kind === 'table' && (!rowKey || table.key.length > 0))
const original = ref<RowValues>({})
const tooLarge = ref<string[]>([])
/** Only what the user changed. A missing column is left alone, or gets its default in a new row. */
const changes = ref<RowValues>({})
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const json = ref(false)
const target = computed(() => ({ schema: table.schema, table: table.name }))

onMounted(async () => {
  if (!rowKey) return
  loading.value = true
  try {
    const row = await $fetch<{ values: RowValues, tooLarge: string[] }>(`${base}/row`, { method: 'POST', body: { ...target.value, key: rowKey } })
    original.value = row.values
    tooLarge.value = row.tooLarge
  }
  catch (err) { error.value = apiError(err).message }
  finally { loading.value = false }
})

const valueOf = (name: string): string | null | undefined => name in changes.value ? changes.value[name] : original.value[name]
const locked = (c: DataColumn) => !editable.value || c.readonly || tooLarge.value.includes(c.name)

function set(column: DataColumn, value: string | null) {
  const rest = Object.fromEntries(Object.entries(changes.value).filter(([name]) => name !== column.name))
  const unchanged = rowKey ? value === original.value[column.name] : value === '' && !isTextType(column.type)
  changes.value = unchanged ? rest : { ...rest, [column.name]: value }
}

function placeholder(column: DataColumn) {
  if (tooLarge.value.includes(column.name)) return 'Too large to show here'
  if (valueOf(column.name) === null) return 'NULL'
  if (rowKey) return ''
  if (column.default) return `Default: ${column.default}`
  if (column.auto || column.readonly) return 'Automatic'
  return column.nullable ? 'NULL' : 'Required'
}

const dirty = computed(() => Object.keys(changes.value).length > 0)
async function save() {
  if (saving.value || (rowKey && !dirty.value)) return
  saving.value = true
  error.value = ''
  try {
    if (rowKey) await $fetch(`${base}/update`, { method: 'POST', body: { ...target.value, key: rowKey, values: changes.value } })
    else await $fetch(`${base}/insert`, { method: 'POST', body: { ...target.value, values: changes.value } })
    toast.add({ title: rowKey ? 'Row saved' : 'Row added', color: 'success' })
    emit('saved')
  }
  catch (err) { error.value = apiError(err).message }
  finally { saving.value = false }
}
</script>

<template>
  <aside class="flex w-80 shrink-0 flex-col border-l border-default bg-elevated/25">
    <div class="flex h-14 shrink-0 items-center justify-between border-b border-default px-3">
      <h2 class="text-sm font-medium">{{ rowKey ? 'Row detail' : 'New row' }}</h2>
      <UButton icon="i-lucide-x" aria-label="Close" size="sm" color="neutral" variant="ghost" @click="emit('close')" />
    </div>
    <div v-if="rowKey" class="flex items-center gap-1 border-b border-default p-2">
      <UButton icon="i-lucide-pencil" label="Edit" size="sm" :variant="json ? 'ghost' : 'solid'" @click="json = false" />
      <UButton icon="i-lucide-braces" label="JSON" size="sm" :variant="json ? 'solid' : 'ghost'" @click="json = true" />
      <UButton v-if="editable" icon="i-lucide-trash-2" label="Delete" size="sm" color="error" variant="ghost" class="ml-auto" @click="emit('remove', rowKey)" />
    </div>

    <pre v-if="json" class="flex-1 overflow-auto p-3 font-mono text-xs">{{ JSON.stringify(original, null, 2) }}</pre>
    <form v-else id="row-form" class="flex-1 space-y-4 overflow-y-auto p-3" @submit.prevent="save">
      <p v-if="loading" class="text-sm text-muted">Loading…</p>
      <template v-else>
        <div v-for="column in table.columns" :key="column.name">
          <div class="mb-1 flex h-6 items-center gap-2">
            <label :for="`field-${column.name}`" class="truncate text-xs font-medium">{{ column.name }}</label>
            <DataTypeBadge :type="column.type" :pk="column.pk" />
            <UButton
              v-if="column.nullable && !locked(column)" label="NULL" size="xs" color="neutral" class="ml-auto"
              :variant="valueOf(column.name) === null ? 'subtle' : 'ghost'" :aria-label="`Set ${column.name} to NULL`" @click="set(column, null)"
            />
          </div>
          <USelect
            v-if="column.options || column.type === 'boolean'" :id="`field-${column.name}`" class="w-full"
            :items="column.options ?? ['true', 'false']" :model-value="valueOf(column.name) ?? undefined" :placeholder="placeholder(column)"
            :disabled="locked(column)" @update:model-value="set(column, String($event))"
          />
          <UTextarea
            v-else :id="`field-${column.name}`" class="w-full" :rows="1" :maxrows="10" autoresize :ui="{ base: 'font-mono text-xs' }"
            :model-value="valueOf(column.name) ?? ''" :placeholder="placeholder(column)" :disabled="locked(column)"
            @update:model-value="set(column, String($event ?? ''))" @keydown.ctrl.enter.prevent="save"
          />
        </div>
      </template>
    </form>

    <div v-if="editable && !json" class="space-y-2 border-t border-default p-3">
      <UAlert v-if="error" color="error" variant="subtle" :description="error" />
      <div class="flex justify-between gap-2">
        <UButton label="Cancel" size="sm" variant="ghost" @click="emit('close')" />
        <UButton type="submit" form="row-form" label="Save" size="sm" class="flex-1 justify-center" :loading="saving" :disabled="loading || (rowKey !== null && !dirty)" />
      </div>
    </div>
  </aside>
</template>
