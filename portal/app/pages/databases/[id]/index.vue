<script setup lang="ts">
const id = useRoute().params.id as string
// Never show a cached copy: the state may have changed since the last visit.
const { data: db, error, refresh } = await useFetch(`/api/databases/${id}`, { getCachedData: () => undefined })
const { act, start, stop } = useDatabaseActions(refresh)
const copying = computed(() => db.value?.offsite && db.value.backups.some(b => b.status === 'ok' && (!b.offsite || b.offsite === 'uploading')))
usePolling(refresh, () => db.value ? isChanging(db.value) || !!copying.value : false)

const CONNECT_TABS = [
  { label: 'Connection string', icon: 'i-lucide-link', slot: 'direct' as const },
  { label: 'Docker', icon: 'i-lucide-container', slot: 'docker' as const },
  { label: 'Cloudflare Workers', icon: 'i-lucide-cloud', slot: 'workers' as const },
]
const hyperdrive = computed(() => {
  if (!db.value) return { public: '', service: '', create: '' }
  const { container, connection: c } = db.value
  const name = container.replace(/^pg-/, '')
  return {
    public: `npx wrangler hyperdrive create ${name} --connection-string="${c.external}"`,
    service: `npx wrangler vpc service create ${name} --type tcp --tcp-port 5432 --app-protocol postgresql --tunnel-id TUNNEL_ID --ipv4 ${c.ip} --certificate-authority CA_ID --cert-verification-mode verify_ca`,
    create: `npx wrangler hyperdrive create ${name} --service-id SERVICE_ID --database ${c.database} --user ${c.user} --password ${c.password} --scheme postgresql`,
  }
})

const OFFSITE = {
  ok: { label: 'Off-site', icon: 'i-lucide-cloud-check', color: 'success' as const },
  failed: { label: 'Not off-site', icon: 'i-lucide-cloud-alert', color: 'error' as const },
  uploading: { label: 'Uploading', icon: 'i-lucide-cloud-upload', color: 'info' as const },
  waiting: { label: 'Waiting', icon: 'i-lucide-cloud', color: 'neutral' as const },
}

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
        <div v-if="!isChanging(db)" class="flex flex-wrap gap-2">
          <UButton v-if="db.status === 'ready'" :to="`/databases/${id}/data`" icon="i-lucide-table" label="Browse data" />
          <UButton v-if="db.status === 'ready'" icon="i-lucide-square" label="Stop" color="neutral" variant="outline" @click="stop(id)" />
          <UButton v-else icon="i-lucide-play" :label="{ error: 'Retry', deleted: 'Restore' }[db.status as string] ?? 'Start'" @click="start(id)" />
          <ChangeSize v-if="db.status !== 'deleted'" :id="id" :current="db.size" :running="db.status !== 'stopped'" @changed="refresh()" />
          <UButton v-if="db.status !== 'deleted'" icon="i-lucide-trash-2" label="Delete" color="error" variant="outline" @click="deleteOpen = true" />
        </div>
      </div>

      <UAlert v-if="db.error" color="error" variant="subtle" title="Something went wrong">
        <template #description><pre class="overflow-x-auto whitespace-pre-wrap text-xs">{{ db.error }}</pre></template>
      </UAlert>

      <UCard>
        <template #header><h2 class="font-semibold">Connect</h2></template>
        <div class="space-y-5">
          <PublicAccess
            v-if="db.status !== 'deleted'" :id="id" :enabled="db.public" :host="db.publicHost" :port="db.port"
            :trusted="db.trustedCertificate" :disabled="isChanging(db)" @changed="refresh()"
          />
          <SuperuserNotice v-if="db.superuser && db.status !== 'deleted'" :id="id" :disabled="db.status !== 'ready' || isChanging(db)" @changed="refresh()" />
          <UTabs :items="CONNECT_TABS" variant="link" :unmount-on-hide="false" :ui="{ content: 'pt-3' }">
            <template #direct>
              <CopyField label="Connection string" :value="db.connection.external" secret :hint="db.public ? 'Works from anywhere' : 'Works on this server only. Turn on public access to connect from elsewhere'" />
            </template>
            <template #docker>
              <CopyField label="Connection string" :value="db.connection.internal" secret hint="For apps in Docker on this server. Add them to the pgstack network" />
            </template>
            <template #workers>
              <div class="space-y-5">
                <template v-if="db.public">
                  <CopyField label="Create the Hyperdrive" :value="hyperdrive.public" secret hint="Then add the id it prints to your Worker's wrangler config" />
                </template>
                <template v-else>
                  <p class="text-sm text-muted">Uses your Cloudflare Tunnel, so no port is opened. The README explains the one-time setup that gives you TUNNEL_ID and CA_ID.</p>
                  <CopyField label="1. Register the database" :value="hyperdrive.service" />
                  <CopyField label="2. Create the Hyperdrive" :value="hyperdrive.create" secret hint="Use the SERVICE_ID from step 1, then add the id it prints to your Worker's wrangler config" />
                </template>
              </div>
            </template>
          </UTabs>
          <div class="grid gap-5 sm:grid-cols-2">
            <CopyField label="Host" :value="db.connection.host" />
            <CopyField label="Port" :value="String(db.connection.port)" />
            <CopyField label="Database" :value="db.connection.database" />
            <CopyField label="User" :value="db.connection.user" />
            <div class="space-y-2">
              <CopyField label="Password" :value="db.connection.password" secret />
              <ChangePassword v-if="db.status !== 'deleted'" :id="id" :disabled="db.status !== 'ready' || isChanging(db)" @changed="refresh()" />
            </div>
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
              <span v-if="db.offsite && b.offsite === 'failed'" class="block text-xs text-error">Off-site copy failed: {{ b.offsiteError }}</span>
            </span>
            <UBadge
              v-if="db.offsite && b.status === 'ok'" variant="subtle"
              v-bind="OFFSITE[b.offsite ?? 'waiting']"
            />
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
