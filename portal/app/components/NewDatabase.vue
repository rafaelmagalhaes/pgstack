<script setup lang="ts">
const { project } = defineProps<{ project: { id: string, name: string } }>()
const emit = defineEmits<{ created: [] }>()
const open = ref(false)
const name = ref('')
const size = ref('small')
const error = ref('')
const overcommit = ref(false)
const loading = ref(false)
watch(open, () => {
  name.value = error.value = ''
  size.value = 'small'
  overcommit.value = false
})
watch(size, () => {
  overcommit.value = false
  error.value = ''
})

async function submit() {
  loading.value = true
  error.value = ''
  try {
    await $fetch('/api/databases', { method: 'POST', body: { projectId: project.id, name: name.value, size: size.value, allowOvercommit: overcommit.value } })
    open.value = false
    emit('created')
  }
  catch (err) {
    const { message, code } = apiError(err)
    error.value = message
    overcommit.value = code === 'overcommit'
  }
  finally { loading.value = false }
}
</script>

<template>
  <UModal v-model:open="open" :title="`New database in ${project.name}`" description="Starts a separate Postgres instance.">
    <UButton icon="i-lucide-plus" label="New database" size="sm" color="neutral" variant="outline" />
    <template #body>
      <form id="new-database" class="space-y-5" @submit.prevent="submit">
        <UFormField label="Name" :help="`Instance name: pg-${project.name}-${name || '…'}`">
          <UInput v-model="name" placeholder="dev" autocomplete="off" autofocus class="w-full" />
        </UFormField>
        <URadioGroup v-model="size" legend="Size" :items="SIZE_OPTIONS" variant="table" />
        <UAlert v-if="error" :color="overcommit ? 'warning' : 'error'" variant="subtle" :description="error" />
      </form>
    </template>
    <template #footer>
      <UButton type="submit" form="new-database" :label="overcommit ? 'Create anyway' : 'Create database'" :color="overcommit ? 'warning' : 'primary'" :loading="loading" :disabled="!name" />
    </template>
  </UModal>
</template>
