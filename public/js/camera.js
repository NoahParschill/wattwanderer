// Kamera: Verfolger (schwebend hinter dem Fahrer) und POV; Umsehen per Controller-Stick oder Pfeiltasten
import * as THREE from 'three';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), UP = new THREE.Vector3(0, 1, 0);
const dead = v => Math.abs(v) < .14 ? 0 : Math.sign(v) * (Math.abs(v) - .14) / .86;

export class CameraRig {
  constructor(cam) {
    this.cam = cam; this.view = 0; this.snap = true; this.keys = new Set(); this.yaw = 0; this.pitch = 0; this.zoom = 1;
    this.eye = new THREE.Vector3(); this.look = new THREE.Vector3(); this.t = 0; this.btn = {}; this.onButton = null; this.pad = null; this.drag = null;
  }
  toggle() { this.view = this.view ? 0 : 1; this.snap = true; }
  key(k, down) { if (!/^Arrow(Left|Right|Down|Up)$/.test(k)) return false; down ? this.keys.add(k) : this.keys.delete(k); return true; }

  /** liest den ersten angeschlossenen Controller: rechter (oder linker) Stick = umsehen */
  input(dt) {
    let ty = 0, tp = 0; this.pad = null;
    for (const p of navigator.getGamepads?.() || []) if (p?.connected && p.axes.length >= 2) { this.pad = p; break; }
    if (this.pad) {
      const a = this.pad.axes, rx = dead(a[2] || 0), ry = dead(a[3] || 0), lx = dead(a[0]), ly = dead(a[1]);
      const x = Math.abs(rx) + Math.abs(ry) > .02 ? rx : lx, y = Math.abs(rx) + Math.abs(ry) > .02 ? ry : ly;
      // Stick-Richtung = Blickrichtung: links/rechts drehen, nach unten ziehen = nach hinten
      if (Math.hypot(x, y) > .02) { const m = Math.min(1, Math.hypot(x, y)); ty = y > .35 ? Math.atan2(x, -y) * m : x * Math.PI * .62; tp = y < 0 ? -y * .45 : 0; }
      for (const [i, n] of [[3, 'view'], [0, 'wave'], [9, 'pause']]) { const d = !!this.pad.buttons[i]?.pressed; if (d && !this.btn[i]) this.onButton?.(n); this.btn[i] = d; }
      const z = (this.pad.buttons[7]?.value || 0) - (this.pad.buttons[6]?.value || 0); this.zoom = clamp(this.zoom + z * dt, .55, 2.6);
    }
    const k = this.keys, L = k.has('ArrowLeft'), Rr = k.has('ArrowRight'), B = k.has('ArrowDown');
    if (B) ty = L ? -2.4 : Rr ? 2.4 : Math.PI; else if (L) ty = -Math.PI / 2; else if (Rr) ty = Math.PI / 2;
    if (k.has('ArrowUp')) tp = .4;
    if (this.drag) { ty = clamp(this.drag[0], -Math.PI, Math.PI); tp = clamp(this.drag[1], -.3, .6); } // Wischen auf dem Handy
    const f = 1 - Math.exp(-dt * 6); this.yaw += (ty - this.yaw) * f; this.pitch += (tp - this.pitch) * f;
  }

  /** s: {mode, p:{x,y,z,tx,tz}, speed, grade, tunnel, bridge, ahead:{x,y,z}, world} – alle Koordinaten absolut */
  update(dt, s) {
    this.t += dt; if (s.mode === 'ride') this.input(dt); else { this.yaw = this.pitch = 0; }
    const { p, world } = s, e = new THREE.Vector3(), l = new THREE.Vector3(); let follow = 7, aim = 9;
    // Blickdrehung nach rechts ist positiv: Vorwärts f, rechts r = (-tz, tx)
    const c = Math.cos(this.yaw), n = Math.sin(this.yaw), fx = p.tx * c - p.tz * n, fz = p.tz * c + p.tx * n;
    if (s.mode === 'menu') {
      const a = Math.atan2(p.tx, p.tz) + .75 + Math.sin(this.t * .12) * .3; e.set(p.x + Math.sin(a) * 4.8, p.y + 1.5, p.z + Math.cos(a) * 4.8); l.set(p.x, p.y + .95, p.z);
      const side = l.clone().sub(e).cross(UP).normalize().multiplyScalar(innerWidth > 1180 ? -.12 : 0); e.add(side); l.add(side); follow = 3;
    } else if (this.view === 0) {
      const b = s.tunnel ? 3.6 : (6.6 + s.speed * .15) * this.zoom, h = s.tunnel ? 2.1 : 2.7 * this.zoom /* tiefer und flacher: mehr Panorama im Bild */, w = Math.abs(this.yaw) / Math.PI;
      e.set(p.x - fx * b, p.y + h - s.grade * .03, p.z - fz * b);
      const ax = p.x + fx * 13, az = p.z + fz * 13, turn = clamp(w * 4, 0, 1);
      l.set((s.ahead.x * (1 - turn) + ax * turn) * .62 + p.x * .38, (s.ahead.y * (1 - turn) + p.y * turn) * .62 + p.y * .38 + 1.55 + this.pitch * 9, (s.ahead.z * (1 - turn) + az * turn) * .62 + p.z * .38);
    } else {
      const bob = Math.sin(this.t * 9) * Math.min(1, s.speed / 6) * .008; e.set(p.x + p.tx * .3, p.y + 1.62 + bob, p.z + p.tz * .3);
      const turn = clamp(Math.abs(this.yaw) * 1.6, 0, 1); l.set((s.ahead.x * (1 - turn)) + (p.x + fx * 20) * turn, (s.ahead.y * (1 - turn) + p.y * turn) + 1.25 + this.pitch * 14, (s.ahead.z * (1 - turn)) + (p.z + fz * 20) * turn); follow = 22; aim = 12;
    }
    if (!s.tunnel && !s.bridge) { const h = world.heightAt(e.x, e.z); if (h != null) e.y = Math.max(e.y, h + (this.view ? 1 : 1.1)); }
    const jump = this.snap || this.eye.distanceTo(e) > 90; this.snap = false;
    this.eye.lerp(e, jump ? 1 : 1 - Math.exp(-dt * follow)); this.look.lerp(l, jump ? 1 : 1 - Math.exp(-dt * aim));
    this.cam.position.copy(this.eye).sub(world.o); this.cam.lookAt(this.look.x - world.o.x, this.look.y, this.look.z - world.o.z); this.cam.updateMatrixWorld();
  }
}
