import type * as Babylon from '@babylonjs/core'

declare global {
  interface Window {
    BABYLON: typeof Babylon
  }
}

export {}
