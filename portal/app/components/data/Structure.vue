<script setup lang="ts">
defineProps<{ table: DataTable }>()
</script>

<template>
  <div class="flex-1 space-y-8 overflow-auto p-4">
    <section>
      <h2 class="mb-3 flex items-center gap-2 text-sm font-medium">
        <UIcon name="i-lucide-columns-3" class="text-muted" /> Columns
        <UBadge size="sm" variant="subtle">{{ table.columns.length }}</UBadge>
      </h2>
      <div class="overflow-x-auto rounded-lg border border-default">
        <table class="w-full text-left text-sm">
          <thead class="bg-elevated/50 text-muted">
            <tr><th v-for="h in ['Name', 'Type', 'Nullable', 'Default']" :key="h" class="px-3 py-2 font-medium">{{ h }}</th></tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr v-for="column in table.columns" :key="column.name">
              <td class="px-3 py-2 font-mono text-xs">{{ column.name }}</td>
              <td class="px-3 py-2"><DataTypeBadge :type="column.type" :pk="column.pk" /></td>
              <td class="px-3 py-2 text-muted">{{ column.nullable ? 'Yes' : 'No' }}</td>
              <td class="px-3 py-2 font-mono text-xs text-muted">{{ column.default ?? (column.auto ? 'identity' : '–') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-for="group in [{ title: 'Indexes', icon: 'i-lucide-list-tree', items: table.indexes }, { title: 'Foreign keys', icon: 'i-lucide-link', items: table.foreignKeys }]" v-show="group.items.length" :key="group.title">
      <h2 class="mb-3 flex items-center gap-2 text-sm font-medium"><UIcon :name="group.icon" class="text-muted" /> {{ group.title }}</h2>
      <ul class="space-y-2">
        <li v-for="item in group.items" :key="item.name" class="rounded-lg border border-default px-3 py-2 font-mono text-xs">
          <span class="flex items-center gap-2">
            {{ item.name }}
            <UBadge v-if="'primary' in item && item.primary" size="sm" variant="subtle" class="px-1 py-0 text-[10px]">PK</UBadge>
            <UBadge v-else-if="'unique' in item && item.unique" size="sm" variant="subtle" class="px-1 py-0 text-[10px]">UNIQUE</UBadge>
          </span>
          <span class="mt-1 block text-muted">{{ item.definition }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>
