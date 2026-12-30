<script setup lang="ts">
const { id, disabled } = defineProps<{ id: string, disabled: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const toast = useToast()
const open = ref(false)
const password = ref('')
const error = ref('')
const saving = ref(false)
watch(open, () => {
  password.value = ''
  error.value = ''
})

function generate() {
  password.value = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function submit() {
  saving.value = true
  error.value = ''
  try {
    await $fetch(`/api/databases/${id}/password`, { method: 'POST', body: { password: password.value } })
    open.value = false
    toast.add({ title: 'Password changed', description: 'Update it in your apps.', color: 'success' })
    emit('changed')
  }
  catch (err) { error.value = apiError(err).message }
  finally { saving.value = false }
}
</script>

<template>
  <UModal v-model:open="open" title="Change password" description="If you already changed it with SQL, enter that password here.">
    <UButton icon="i-lucide-key-round" label="Change password" size="sm" color="neutral" variant="outline" :disabled="disabled" />
    <template #body>
      <form id="change-password" class="space-y-5" @submit.prevent="submit">
        <UFormField label="New password" help="12 to 128 letters, numbers, dots, dashes and underscores">
          <div class="flex gap-1">
            <UInput v-model="password" autocomplete="off" autofocus class="flex-1" :ui="{ base: 'font-mono text-xs' }" />
            <UButton label="Generate" color="neutral" variant="outline" @click="generate" />
          </div>
        </UFormField>
        <p class="text-sm text-muted">Apps need the new password the next time they connect. The database does not restart, and open connections stay open.</p>
        <UAlert v-if="error" color="error" variant="subtle" :description="error" />
      </form>
    </template>
    <template #footer>
      <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
      <UButton type="submit" form="change-password" label="Change password" :loading="saving" :disabled="!password" />
    </template>
  </UModal>
</template>
