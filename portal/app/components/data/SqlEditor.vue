<script setup lang="ts">
const { base, databaseId } = defineProps<{ base: string, databaseId: string }>()
const emit = defineEmits<{ ran: [] }>()

interface Result { command: string | null, rowCount: number | null, columns: string[], rows: (string | null)[][], truncated: boolean }

const { items: history, save: saveHistory } = useSaved<string>(`pgstack:history:${databaseId}`, 100)
const { items: favorites, save: saveFavorites } = useSaved<string>(`pgstack:favorites:${databaseId}`, 200)
const sql = ref(history.value[0] ?? 'SELECT 1;')
const editor = useTemplateRef<HTMLTextAreaElement>('editor')
const output = ref<{ ms: number, results: Result[] }>()
const error = ref<{ message: string, extra: string[] } | null>(null)
const running = ref(false)
const showSaved = ref(true)
const tab = ref<'history' | 'favorites'>('history')
const search = ref('')
const listed = computed(() => (tab.value === 'history' ? history.value : favorites.value).filter(q => q.toLowerCase().includes(search.value.trim().toLowerCase())))

async function execute() {
  if (running.value) return
  // Run only the selected part, if there is one.
  const { selectionStart = 0, selectionEnd = 0 } = editor.value ?? {}
  const query = sql.value.slice(selectionStart, selectionEnd).trim() || sql.value.trim()
  if (!query) return
  running.value = true
  error.value = null
  output.value = undefined
  if (query.length <= 20_000) saveHistory([query, ...history.value.filter(q => q !== query)])
  try {
    output.value = await $fetch<{ ms: number, results: Result[] }>(`${base}/query`, { method: 'POST', body: { sql: query } })
    emit('ran')
  }
  catch (err) {
    const info = (err as { data?: { data?: { detail?: string, hint?: string, position?: number } } }).data?.data
    const line = info?.position ? query.slice(0, info.position - 1).split('\n').length : undefined
    error.value = {
      message: apiError(err).message,
      extra: [line && `Line ${line}`, info?.detail, info?.hint && `Hint: ${info.hint}`].filter((s): s is string => !!s),
    }
  }
  finally { running.value = false }
}

function toggleFavorite(query: string) {
  if (!query) return
  saveFavorites(favorites.value.includes(query) ? favorites.value.filter(q => q !== query) : [query, ...favorites.value])
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex h-14 shrink-0 items-center gap-3 border-b border-default px-3">
      <UButton icon="i-lucide-play" label="Execute" size="sm" :loading="running" @click="execute" />
      <span class="text-xs text-muted">Ctrl+Enter</span>
      <UButton
        icon="i-lucide-star" aria-label="Save as favorite" size="sm" class="ml-auto" :color="favorites.includes(sql.trim()) ? 'warning' : 'neutral'"
        variant="ghost" @click="toggleFavorite(sql.trim())"
      />
      <UButton icon="i-lucide-panel-right" aria-label="Toggle history" size="sm" color="neutral" variant="ghost" @click="showSaved = !showSaved" />
    </div>

    <div class="flex min-h-0 flex-1">
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="border-b border-default p-3">
          <textarea
            ref="editor" v-model="sql" aria-label="SQL" spellcheck="false" autocomplete="off"
            class="block h-36 min-h-20 w-full resize-y rounded-md border border-accented bg-default p-2.5 font-mono text-sm outline-none focus:border-primary"
            @keydown.ctrl.enter.prevent="execute" @keydown.meta.enter.prevent="execute"
          />
        </div>
        <div class="min-h-0 flex-1 space-y-6 overflow-auto p-3">
          <UAlert v-if="error" color="error" variant="subtle" :title="error.message">
            <template v-if="error.extra.length" #description><p v-for="line in error.extra" :key="line">{{ line }}</p></template>
          </UAlert>
          <p v-else-if="running" class="pt-8 text-center text-sm text-muted">Running…</p>
          <p v-else-if="!output" class="pt-8 text-center text-muted">Run a SQL query</p>
          <template v-else>
            <section v-for="(result, i) in output.results" :key="i">
              <p class="mb-2 text-xs text-muted">
                {{ result.command ?? 'Done' }}<template v-if="result.rowCount !== null"> · {{ result.rowCount.toLocaleString() }} {{ result.rowCount === 1 ? 'row' : 'rows' }}</template>
                <template v-if="i === output.results.length - 1"> · {{ output.ms }} ms</template>
                <span v-if="result.truncated" class="text-warning"> · showing the first {{ result.rows.length.toLocaleString() }}</span>
              </p>
              <div v-if="result.columns.length" class="max-h-[60vh] overflow-auto rounded-lg border border-default">
                <table class="w-full text-left">
                  <thead class="sticky top-0 bg-elevated text-sm text-muted">
                    <tr><th v-for="(name, c) in result.columns" :key="c" class="whitespace-nowrap px-3 py-2 font-medium">{{ name }}</th></tr>
                  </thead>
                  <tbody class="divide-y divide-default font-mono text-xs">
                    <tr v-for="(row, r) in result.rows" :key="r">
                      <td v-for="(cell, c) in row" :key="c" class="max-w-md truncate whitespace-pre px-3 py-1.5" :title="cell?.slice(0, 2000)">
                        <span v-if="cell === null" class="italic text-dimmed">NULL</span>
                        <template v-else>{{ cell.slice(0, 500) }}</template>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </template>
        </div>
      </div>

      <aside v-if="showSaved" class="flex w-72 shrink-0 flex-col border-l border-default bg-elevated/25">
        <div class="grid grid-cols-2 gap-1 p-2">
          <UButton icon="i-lucide-history" label="History" size="sm" block :variant="tab === 'history' ? 'solid' : 'ghost'" @click="tab = 'history'" />
          <UButton icon="i-lucide-star" label="Favorites" size="sm" block :variant="tab === 'favorites' ? 'solid' : 'ghost'" @click="tab = 'favorites'" />
        </div>
        <div class="border-b border-default px-2 pb-2">
          <UInput v-model="search" icon="i-lucide-search" placeholder="Search..." size="sm" class="w-full" />
        </div>
        <ul class="flex-1 overflow-y-auto p-2">
          <li v-for="query in listed" :key="query" class="group flex items-start rounded-md hover:bg-elevated">
            <button type="button" class="min-w-0 flex-1 p-2 text-left font-mono text-xs" :title="query" @click="sql = query">
              <span class="line-clamp-3 whitespace-pre-wrap break-words">{{ query }}</span>
            </button>
            <UButton
              icon="i-lucide-star" :aria-label="favorites.includes(query) ? 'Remove favorite' : 'Add favorite'" size="xs" variant="ghost"
              :color="favorites.includes(query) ? 'warning' : 'neutral'" @click="toggleFavorite(query)"
            />
          </li>
          <li v-if="!listed.length" class="p-4 text-center text-xs text-muted">{{ tab === 'history' ? 'Queries you run appear here' : 'Star a query to keep it here' }}</li>
        </ul>
        <UButton v-if="tab === 'history' && history.length" label="Clear history" size="xs" color="neutral" variant="ghost" class="m-2" @click="saveHistory([])" />
      </aside>
    </div>
  </div>
</template>
