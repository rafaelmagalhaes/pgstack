<script setup lang="ts">
const emit = defineEmits<{ created: [] }>()
const open = ref(false)
const name = ref('')
const error = ref('')
const loading = ref(false)
watch(open, () => { name.value = error.value = '' })

async function submit() {
  loading.value = true
  error.value = ''
  try {
    await $fetch('/api/projects', { method: 'POST', body: { name: name.value } })
    open.value = false
    emit('created')
  }
  catch (err) { error.value = apiError(err).message }
  finally { loading.value = false }
}
</script>

<template>
  <UModal v-model:open="open" title="New project" description="A project groups databases, for example prod and dev.">
    <UButton icon="i-lucide-plus" label="New project" />
    <template #body>
      <form id="new-project" @submit.prevent="submit">
        <UFormField label="Name" help="Lowercase letters, numbers and dashes" :error="error || undefined">
          <UInput v-model="name" placeholder="my-app" autocomplete="off" autofocus class="w-full" />
        </UFormField>
      </form>
    </template>
    <template #footer>
      <UButton type="submit" form="new-project" label="Create project" :loading="loading" :disabled="!name" />
    </template>
  </UModal>
</template>
