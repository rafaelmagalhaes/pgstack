export default defineNuxtRouteMiddleware(async (to) => {
  const { data } = await authClient.getSession()
  if (!data && to.path !== '/login') return navigateTo('/login')
  if (data && to.path === '/login') return navigateTo('/')
})
