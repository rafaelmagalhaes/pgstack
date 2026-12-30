<script setup lang="ts">
const id = useRoute().params.id as string
// Never show a cached copy: the state may have changed since the last visit.
const { data: db, error, refresh } = await useFetch(`/api/databases/${id}`, { getCachedData: () => undefined })
const { act, start, stop } = useDatabaseActions(refresh)
usePolling(refresh, () => db.value ? isChanging(db.value) : false)

const deleteOpen = ref(false)
const skipBackup = ref(false)

const backup = () => act('Could not start a backup', () => $fetch(`/api/databases/${id}/backup`, { method: 'POST' }))
const deleteBackup = (backupId: string) => act('Could not delete the backup', () => $fetch(`/api/backups/${backupId}`, { method: 'DELETE' }))
async function remove() {
  const ok = await act('Could not delete', () => $fetch(`/api/databases/${id}`, { method: 'DELETE', body: { confirm: db.value!.container, skipBackup: skipBackup.value } }))
  if (ok) await navigateTo('/')
  return ok
}
</script>

<template>
  <div class="space-y-6">
    <UButton to="/" icon="i-lucide-arrow-left" label="Projects" color="neutral" variant="link" class="px-0" />
    <UAlert v-if="error" color="error" variant="subtle" :description="apiError(error).message" />

    <template v-if="db">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div class="flex items-center gap-3">
            <h1 class="text-2xl font-semibold">{{ db.project }} / {{ db.name }}</h1>
            <StatusBadge :status="db.status" :busy="db.busy" />
          </div>
          <p class="text-sm text-muted">
            {{ db.container }} · {{ db.size }} · {{ db.memory === null ? '' : `${formatBytes(db.memory)} of ` }}{{ formatBytes(db.memoryLimit) }} memory
          </p>
        </div>
        <div v-if="!isChanging(db)" class="flex gap-2">
          <UButton v-if="db.status === 'ready'" :to="`/databases/${id}/data`" icon="i-lucide-table" label="Browse data" />
          <UButton v-if="db.status === 'ready'" icon="i-lucide-square" label="Stop" color="neutral" variant="outline" @click="stop(id)" />
          <UButton v-else icon="i-lucide-play" :label="{ error: 'Retry', deleted: 'Restore' }[db.status as string] ?? 'Start'" @click="start(id)" />
          <UButton v-if="db.status !== 'deleted'" icon="i-lucide-trash-2" label="Delete" color="error" variant="outline" @click="deleteOpen = true" />
        </div>
      </div>

      <UAlert v-if="db.error" color="error" variant="subtle" title="Something went wrong">
        <template #description><pre class="overflow-x-auto whitespace-pre-wrap text-xs">{{ db.error }}</pre></template>
      </UAlert>

      <UCard>
        <template #header><h2 class="font-semibold">Connect</h2></template>
        <div class="space-y-5">
          <CopyField label="Connection string" :value="db.connection.external" secret hint="For apps on this machine, or your network if BIND_IP allows it" />
          <CopyField label="Connection string for containers" :value="db.connection.internal" secret hint="For containers on the pgstack network" />
          <div class="grid gap-5 sm:grid-cols-2">
            <CopyField label="Host" :value="db.connection.host" />
            <CopyField label="Port" :value="String(db.connection.port)" />
            <CopyField label="Database" :value="db.connection.database" />
            <CopyField label="User" :value="db.connection.user" />
            <CopyField label="Password" :value="db.connection.password" secret />
            <CopyField label="Fixed network address" :value="db.connection.ip" hint="For Cloudflare Hyperdrive, with port 5432" />
          </div>
        </div>
      </UCard>

      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="font-semibold">Backups</h2>
            <UButton icon="i-lucide-archive" label="Back up now" size="sm" color="neutral" variant="outline" :disabled="db.status !== 'ready' || isChanging(db)" @click="backup" />
          </div>
        </template>
        <p v-if="!db.backups.length" class="p-4 text-sm text-muted sm:px-6">None yet. Running databases are backed up every day.</p>
        <ul v-else class="divide-y divide-default">
          <li v-for="b in db.backups" :key="b.id" class="flex flex-wrap items-center gap-3 px-4 py-3 text-sm sm:px-6">
            <span class="min-w-40 flex-1">
              {{ formatDate(b.createdAt) }}
              <span v-if="b.error" class="block text-xs text-error">{{ b.error }}</span>
            </span>
            <UBadge color="neutral" variant="subtle" class="capitalize">{{ b.kind }}</UBadge>
            <span class="w-20 text-right tabular-nums text-muted">{{ b.status === 'ok' ? formatBytes(b.size) : b.status }}</span>
            <UButton v-if="b.status === 'ok'" :to="`/api/backups/${b.id}`" external download icon="i-lucide-download" aria-label="Download backup" size="sm" color="neutral" variant="ghost" />
            <UButton v-if="b.status !== 'running'" icon="i-lucide-trash-2" aria-label="Delete backup" size="sm" color="neutral" variant="ghost" @click="deleteBackup(b.id)" />
          </li>
        </ul>
      </UCard>

      <ConfirmName v-model:open="deleteOpen" title="Delete database" :name="db.container" action="Delete database" :run="remove">
        <p class="text-sm">A final backup is taken, then the database moves to the trash. You can restore it from there for a few days.</p>
        <UCheckbox v-model="skipBackup" label="Skip the final backup" description="Use this if the database is broken and cannot be backed up" />
      </ConfirmName>
    </template>
  </div>
</template>
