<script setup lang="ts">
const toast = useToast()

async function signOut() {
  const { error } = await authClient.signOut()
  if (error) return toast.add({ title: 'Could not sign out', description: error.message, color: 'error' })
  await navigateTo('/login')
}
</script>

<template>
  <div class="min-h-screen">
    <header class="border-b border-default">
      <UContainer class="flex h-14 items-center justify-between">
        <NuxtLink to="/" class="flex items-center gap-2 font-semibold">
          <UIcon name="i-lucide-database" class="size-5 text-primary" />
          pgstack
        </NuxtLink>
        <div class="flex items-center gap-1">
          <UButton to="/api/ca" external download="ca.pem" icon="i-lucide-shield-check" label="CA certificate" color="neutral" variant="ghost" />
          <UColorModeButton />
          <UButton icon="i-lucide-log-out" label="Sign out" color="neutral" variant="ghost" @click="signOut" />
        </div>
      </UContainer>
    </header>
    <UContainer as="main" class="py-8">
      <slot />
    </UContainer>
  </div>
</template>
