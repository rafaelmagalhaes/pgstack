export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  modules: ['@nuxt/ui'],
  // Admin tool behind a login: a plain SPA keeps the server small and simple.
  ssr: false,
  devtools: { enabled: false },
  telemetry: false,
  css: ['~/assets/main.css'],
  app: { head: { title: 'pgstack', htmlAttrs: { lang: 'en' } } },
  // System fonts, so neither the build nor the browser contacts a font service.
  ui: { fonts: false },
  // Outside /api, because icons are also needed on the login page.
  icon: { localApiEndpoint: '/_icons', provider: 'server', clientBundle: { scan: true } },
})
