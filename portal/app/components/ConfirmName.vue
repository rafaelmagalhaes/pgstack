<script setup lang="ts">
/** A dialog for destructive actions: the name has to be typed first. */
const { name } = defineProps<{ title: string, name: string, action: string, run: () => Promise<boolean> }>()
const open = defineModel<boolean>('open', { default: false })
const typed = ref('')
const loading = ref(false)
watch(open, () => { typed.value = '' })
</script>

<template>
  <UModal v-model:open="open" :title="title">
    <template #body>
      <form
        id="confirm-form" class="space-y-4"
        @submit.prevent="async () => { if (typed !== name || loading) return; loading = true; if (await run()) open = false; loading = false }"
      >
        <slot />
        <UFormField :label="`Type ${name} to confirm`">
          <UInput v-model="typed" autocomplete="off" autofocus class="w-full" />
        </UFormField>
      </form>
    </template>
    <template #footer>
      <UButton label="Cancel" color="neutral" variant="outline" @click="open = false" />
      <UButton type="submit" form="confirm-form" :label="action" color="error" :disabled="typed !== name" :loading="loading" />
    </template>
  </UModal>
</template>
