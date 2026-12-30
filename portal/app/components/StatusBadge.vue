<script setup lang="ts">
const { status, busy = null } = defineProps<{ status: string, busy?: string | null }>()

const color = computed(() => {
  if (status === 'ready') return 'success'
  if (status === 'error' || status === 'down') return 'error'
  if (status === 'stopped' || status === 'deleted') return 'neutral'
  return 'warning'
})
const label = computed(() => status === 'ready' && busy === 'backup' ? 'backing up' : status)
</script>

<template>
  <UBadge :color="color" variant="subtle" class="capitalize" data-testid="status">{{ label }}</UBadge>
</template>
