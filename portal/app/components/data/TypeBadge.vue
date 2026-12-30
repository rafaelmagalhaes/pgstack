<script setup lang="ts">
defineProps<{ type: string, pk?: boolean }>()
</script>

<template>
  <span class="inline-flex gap-1">
    <UBadge v-if="pk" size="sm" variant="subtle" color="primary" class="px-1 py-0 font-mono text-[10px]">PK</UBadge>
    <UBadge size="sm" variant="subtle" :color="typeColor(type)" class="px-1 py-0 font-mono text-[10px]" :title="type">{{ shortType(type) }}</UBadge>
  </span>
</template>
