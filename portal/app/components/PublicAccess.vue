<script setup lang="ts">
const { id, enabled, host, port, trusted, disabled } = defineProps<{
  id: string, enabled: boolean, host: string, port: number, trusted: boolean, disabled: boolean
}>()
const emit = defineEmits<{ changed: [] }>()
const toast = useToast()
const open = ref(false)
const saving = ref(false)

async function change() {
  saving.value = true
  try { await $fetch(`/api/databases/${id}/public`, { method: 'POST', body: { public: !enabled } }) }
  catch (err) { toast.add({ title: 'Could not change access', description: apiError(err).message, color: 'error' }) }
  finally {
    saving.value = false
    open.value = false
    emit('changed')
  }
}
</script>

<template>
  <div class="flex items-start justify-between gap-4 rounded-lg border border-default p-4">
    <div class="space-y-1">
      <p class="flex items-center gap-2 text-sm font-medium">
        <UIcon :name="enabled ? 'i-lucide-globe' : 'i-lucide-lock'" :class="enabled ? 'text-warning' : 'text-muted'" />
        {{ enabled ? 'Public access is on' : 'Private' }}
      </p>
      <p class="text-sm text-muted">
        <template v-if="enabled">
          Anyone with the password can connect to {{ host }}:{{ port }}.
          {{ trusted ? 'It has a trusted certificate.' : 'It uses this server\'s own certificate, which some apps reject. See the README to get a trusted one.' }}
        </template>
        <template v-else-if="host">Only this server, its Docker network and Cloudflare Hyperdrive can connect.</template>
        <template v-else>Only this server, its Docker network and Cloudflare Hyperdrive can connect. To allow public access, set DB_HOST in .env first.</template>
      </p>
    </div>
    <UModal v-model:open="open" :title="enabled ? 'Make this database private?' : 'Allow connections from the internet?'">
      <UButton :label="enabled ? 'Make private' : 'Make public'" size="sm" color="neutral" variant="outline" :disabled="disabled || (!enabled && !host)" />
      <template #body>
        <p class="text-sm">
          {{ enabled ? 'Apps that connect over the internet will stop working.' : 'Anyone who gets the password has full control of this database. Limit port access in your server\'s firewall if your apps have fixed addresses.' }}
          The database restarts, so open connections drop for a few seconds.
        </p>
      </template>
      <template #footer>
        <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
        <UButton :label="enabled ? 'Make private' : 'Make public'" :color="enabled ? 'primary' : 'warning'" :loading="saving" @click="change" />
      </template>
    </UModal>
  </div>
</template>
