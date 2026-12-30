<script setup lang="ts">
const { id, disabled } = defineProps<{ id: string, disabled: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const toast = useToast()
const open = ref(false)
const saving = ref(false)

async function change() {
  saving.value = true
  try { await $fetch(`/api/databases/${id}/account`, { method: 'POST' }) }
  catch (err) { toast.add({ title: 'Could not switch the account', description: apiError(err).message, color: 'error' }) }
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
        <UIcon name="i-lucide-shield-alert" class="text-warning" />
        Its account is a superuser
      </p>
      <p class="text-sm text-muted">Anyone with the password also controls the container, and permission rules inside the database do not apply. An ordinary account still owns all of its data.</p>
    </div>
    <UModal v-model:open="open" title="Switch to an ordinary account?">
      <UButton label="Switch account" size="sm" color="neutral" variant="outline" :disabled="disabled" />
      <template #body>
        <p class="text-sm">
          The name, password, address and data stay the same. A backup is taken first, then the database restarts, so open connections drop for a few seconds.
          Apps can no longer do what only a superuser may, such as installing some extensions. You cannot switch back here.
        </p>
      </template>
      <template #footer>
        <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
        <UButton label="Switch account" :loading="saving" @click="change" />
      </template>
    </UModal>
  </div>
</template>
