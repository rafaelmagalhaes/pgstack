<script setup lang="ts">
// Never show a cached copy: the state may have changed since the last visit.
const { data, error, refresh } = await useFetch('/api/overview', { getCachedData: () => undefined })
const { act, start, stop } = useDatabaseActions(refresh)
usePolling(refresh, () => data.value?.projects.some(p => p.databases.some(isChanging)) || data.value?.trash.some(isChanging) || false)

const server = computed(() => data.value?.server)
const available = computed(() => server.value ? server.value.memory - server.value.reserved : 0)

const purging = ref<{ id: string, container: string }>()
const purgeOpen = ref(false)
function askPurge(db: { id: string, container: string }) {
  purging.value = db
  purgeOpen.value = true
}
const purge = () => act('Could not delete', () => $fetch(`/api/trash/${purging.value!.id}`, { method: 'DELETE', body: { confirm: purging.value!.container } }))
const removeProject = (id: string) => act('Could not delete project', () => $fetch(`/api/projects/${id}`, { method: 'DELETE' }))
</script>

<template>
  <div class="space-y-8">
    <UAlert v-if="error" color="error" variant="subtle" title="Cannot load the portal" :description="apiError(error).message" />

    <template v-if="data && server">
      <UAlert
        v-if="data.offsiteFailed.count" color="warning" variant="subtle" icon="i-lucide-cloud-alert"
        :title="`${data.offsiteFailed.count} ${data.offsiteFailed.count === 1 ? 'backup has' : 'backups have'} no off-site copy`"
        :description="`${data.offsiteFailed.error?.replace(/\.?$/, '.')} The portal tries again every hour.`"
      />
      <UAlert
        v-if="data.portalBackup?.error" color="warning" variant="subtle" icon="i-lucide-cloud-alert" title="The portal's own data could not be backed up"
        :description="`${data.portalBackup.error.replace(/\.?$/, '.')} The portal tries again every hour.`"
      />
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold">Projects</h1>
          <p class="text-sm text-muted">
            Database limits: {{ formatBytes(server.committed) }} of {{ formatBytes(available) }} available on this server
          </p>
        </div>
        <NewProject @created="refresh" />
      </div>
      <UProgress
        :model-value="Math.min(100, server.committed / available * 100)" size="sm"
        :color="server.committed > available ? 'error' : 'primary'" aria-label="Memory promised to databases"
      />

      <UCard v-if="!data.projects.length" class="text-center">
        <p class="font-medium">No projects yet</p>
        <p class="text-sm text-muted">Create a project, then add databases to it.</p>
      </UCard>

      <UCard v-for="project in data.projects" :key="project.id" :ui="{ body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-semibold">{{ project.name }}</h2>
            <div class="flex gap-2">
              <UButton v-if="!project.databases.length" icon="i-lucide-trash-2" :aria-label="`Delete project ${project.name}`" size="sm" color="neutral" variant="ghost" @click="removeProject(project.id)" />
              <NewDatabase :project="project" @created="refresh" />
            </div>
          </div>
        </template>
        <p v-if="!project.databases.length" class="p-4 text-sm text-muted sm:px-6">No databases yet.</p>
        <ul v-else class="divide-y divide-default">
          <li v-for="db in project.databases" :key="db.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 sm:px-6">
            <NuxtLink :to="`/databases/${db.id}`" class="min-w-40 flex-1 hover:underline">
              <span class="font-medium">{{ db.name }}</span>
              <span class="block text-xs text-muted">{{ db.container }}</span>
            </NuxtLink>
            <UBadge v-if="db.public" icon="i-lucide-globe" label="Public" color="warning" variant="subtle" />
            <StatusBadge :status="db.status" :busy="db.busy" />
            <span class="w-32 text-right text-sm tabular-nums text-muted">
              {{ db.memory === null ? '–' : formatBytes(db.memory) }} / {{ formatBytes(db.memoryLimit) }}
            </span>
            <span class="w-20 text-right font-mono text-sm text-muted">:{{ db.port }}</span>
            <div class="flex w-44 justify-end">
              <UButton v-if="db.status === 'ready'" :to="`/databases/${db.id}/data`" icon="i-lucide-table" label="Data" size="sm" variant="ghost" />
              <UButton v-if="db.status === 'ready'" icon="i-lucide-square" label="Stop" size="sm" color="neutral" variant="ghost" :disabled="isChanging(db)" @click="stop(db.id)" />
              <UButton v-else-if="!isChanging(db)" icon="i-lucide-play" :label="db.status === 'error' ? 'Retry' : 'Start'" size="sm" color="neutral" variant="ghost" @click="start(db.id)" />
            </div>
          </li>
        </ul>
      </UCard>

      <section v-if="data.trash.length" class="space-y-3">
        <div>
          <h2 class="font-semibold">Trash</h2>
          <p class="text-sm text-muted">Data is kept for {{ data.trashDays }} days, then deleted for good.</p>
        </div>
        <ul class="divide-y divide-default rounded-lg border border-default">
          <li v-for="db in data.trash" :key="db.id" class="flex flex-wrap items-center gap-3 px-4 py-3">
            <NuxtLink :to="`/databases/${db.id}`" class="flex-1 text-sm hover:underline">
              {{ db.container }}
              <span class="block text-xs text-muted">Deleted {{ formatDate(db.deletedAt!) }}</span>
            </NuxtLink>
            <UButton icon="i-lucide-undo-2" label="Restore" size="sm" color="neutral" variant="ghost" @click="start(db.id)" />
            <UButton icon="i-lucide-trash-2" label="Delete now" size="sm" color="error" variant="ghost" @click="askPurge(db)" />
          </li>
        </ul>
      </section>

      <p v-if="data.portalBackup && !data.portalBackup.error" class="text-xs text-muted">
        Projects, ports and passwords backed up {{ formatDate(data.portalBackup.createdAt) }}{{ data.portalBackup.offsite ? ', with an off-site copy' : '' }}.
      </p>
    </template>

    <ConfirmName v-if="purging" v-model:open="purgeOpen" title="Delete for good" :name="purging.container" action="Delete for good" :run="purge">
      <p class="text-sm">This erases the data. It cannot be undone. Backup files stay in the backups folder on the server.</p>
    </ConfirmName>
  </div>
</template>
