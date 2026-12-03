import * as THREE from 'three'
import type { Physics } from '../engine/physics'
import { City } from './city'

/**
 * Scene owner: sky, fog, the procedural city and the sun whose shadow frustum follows the player
 * so shadows stay sharp across the whole map without a huge shadow map.
 */
export class World {
  readonly scene = new THREE.Scene()
  readonly city: City
  readonly sun: THREE.DirectionalLight

  constructor(physics: Physics, shadowSize: number) {
    this.scene.fog = new THREE.Fog('#9aadb8', 92, 420)
    this.scene.background = new THREE.Color('#8ea7b5')
    this.city = new City(physics, shadowSize)
    this.scene.add(this.city.group)
    this.sun = this.city.sun
    this.sun.target.position.set(0, 0, 0)
    this.scene.add(this.sun.target)
  }

  update(target: THREE.Vector3): void {
    this.sun.position.set(target.x - 60, 90, target.z + 95)
    this.sun.target.position.set(target.x, 0, target.z)
  }
}
