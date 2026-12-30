<script setup lang="ts">
definePageMeta({ layout: false })
const email = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

async function submit() {
  loading.value = true
  error.value = ''
  const result = await authClient.signIn.email({ email: email.value, password: password.value })
  loading.value = false
  if (result.error) {
    error.value = result.error.status === 429 ? 'Too many attempts. Wait a minute.' : result.error.message ?? 'Could not sign in'
    return
  }
  await navigateTo('/')
}
</script>

<template>
  <main class="flex min-h-screen items-center justify-center p-4">
    <div class="w-full max-w-sm space-y-6">
    <div class="flex flex-col items-center gap-2 text-center">
      <AppLogo />
      <h1 class="text-2xl font-medium">pgstack</h1>
      <p class="text-sm text-muted">Sign in to manage your databases.</p>
    </div>
    <UCard>
      <form class="space-y-4" @submit.prevent="submit">
        <UFormField label="Email">
          <UInput v-model="email" type="email" name="email" autocomplete="username" required autofocus class="w-full" />
        </UFormField>
        <UFormField label="Password">
          <UInput v-model="password" type="password" name="password" autocomplete="current-password" required class="w-full" />
        </UFormField>
        <UAlert v-if="error" color="error" variant="subtle" :description="error" />
        <UButton type="submit" label="Sign in" block :loading="loading" />
      </form>
    </UCard>
    </div>
  </main>
</template>
