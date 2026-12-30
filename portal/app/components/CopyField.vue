<script setup lang="ts">
const { value, secret = false } = defineProps<{ label: string, value: string, hint?: string, secret?: boolean }>()
const toast = useToast()
const shown = ref(false)
const copied = ref(false)

async function copy() {
  try { await navigator.clipboard.writeText(value) }
  catch {
    // Browsers only allow clipboard access on https and localhost.
    shown.value = true
    toast.add({ title: 'Copying is blocked on http pages', description: 'Select the text and copy it by hand.', color: 'warning' })
    return
  }
  copied.value = true
  setTimeout(() => { copied.value = false }, 1500)
}
</script>

<template>
  <UFormField :label="label" :help="hint">
    <div class="flex gap-1">
      <UInput :model-value="value" :type="secret && !shown ? 'password' : 'text'" autocomplete="off" readonly class="flex-1" :ui="{ base: 'font-mono text-xs' }" />
      <UButton v-if="secret" :icon="shown ? 'i-lucide-eye-off' : 'i-lucide-eye'" :aria-label="shown ? 'Hide' : 'Show'" color="neutral" variant="outline" @click="shown = !shown" />
      <UButton :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" :aria-label="`Copy ${label}`" color="neutral" variant="outline" @click="copy" />
    </div>
  </UFormField>
</template>
