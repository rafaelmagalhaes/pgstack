export default defineEventHandler(async (event) => {
  const path = getRequestURL(event).pathname
  if (!path.startsWith('/api/')) return

  // Block other websites from sending commands through a signed-in browser.
  if (!['GET', 'HEAD'].includes(event.method)) {
    const origin = getHeader(event, 'origin')
    if (origin && URL.parse(origin)?.host !== getRequestHost(event)) {
      throw createError({ statusCode: 403, message: 'Cross-site request blocked' })
    }
  }

  if (path === '/api/health' || path.startsWith('/api/auth/')) return
  const session = await useAuth().api.getSession({ headers: event.headers })
  if (!session) throw createError({ statusCode: 401, message: 'Please sign in' })
})
