import baseManifest from './manifest.base.ts'

export default {
  ...baseManifest,
  background: {
    service_worker: 'background.js',
  },
  // Requested on demand to detect, and hand over from, the original extension
  optional_permissions: ['management'],
}
