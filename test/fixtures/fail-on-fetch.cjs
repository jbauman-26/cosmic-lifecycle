'use strict'
// Preload for collect CLI tests: any fetch is a live network call and must fail.
globalThis.fetch = function fetchGuard() {
  throw new Error('cloud-collect must not make a network call')
}
