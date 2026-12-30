<script setup lang="ts">
const { id, current, running } = defineProps<{ id: string, current: string, running: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const open = ref(false)
const size = ref(current)
const error = ref('')
const overcommit = ref(false)
const saving = ref(false)
watch(open, () => { size.value = current })
watch([open, size], () => {
  overcommit.value = false
  error.value = ''
})

async function submit() {
  saving.value = true
  error.value = ''
  try {
    await $fetch(`/api/databases/${id}/size`, { method: 'POST', body: { size: size.value, allowOvercommit: overcommit.value } })
    open.value = false
    emit('changed')
  }
  catch (err) {
    const { message, code } = apiError(err)
    error.value = message
    overcommit.value = code === 'overcommit'
  }
  finally { saving.value = false }
}
</script>

<template>
  <UModal v-model:open="open" title="Change size" description="The data, address and password stay the same.">
    <UButton icon="i-lucide-gauge" label="Change size" color="neutral" variant="outline" />
    <template #body>
      <div class="space-y-5">
        <URadioGroup v-model="size" legend="Size" :items="SIZE_OPTIONS" variant="table" />
        <p class="text-sm text-muted">
          {{ running ? 'The database restarts, so open connections drop for a few seconds.' : 'The new size is used from the next start.' }}
        </p>
        <UAlert v-if="error" :color="overcommit ? 'warning' : 'error'" variant="subtle" :description="error" />
      </div>
    </template>
    <template #footer>
      <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
      <UButton :label="overcommit ? 'Change anyway' : 'Change size'" :color="overcommit ? 'warning' : 'primary'" :loading="saving" :disabled="size === current" @click="submit" />
    </template>
  </UModal>
</template>
