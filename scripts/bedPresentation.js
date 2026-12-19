import { BoxGeometry, Color, Float32BufferAttribute, MeshLambertMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BED_BLOCK_IDS, BED_TOP, bedAngle } from './bedBlocks.js';

const material = new MeshLambertMaterial({ vertexColors: true });

function part(x, y, z, w, h, d, tint) {
  const geometry = new BoxGeometry(w, h, d).translate(x, y, z);
  const color = new Color(tint);
  const colors = [];
  for (let index = 0; index < geometry.attributes.position.count; index++) {
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}

function bedGeometry(direction, foot) {
  const edge = foot ? 0.33 : -0.33;
  const parts = [
    part(edge, -0.38, -0.34, 0.17, 0.24, 0.16, 0x583219),
    part(edge, -0.38, 0.34, 0.17, 0.24, 0.16, 0x583219),
    part(0, -0.28, 0, 1, 0.15, 0.88, 0x82522e),
    part(0, -0.17, 0, 1, 0.1, 0.87, 0xc8c9bd),
    part(foot ? 0 : 0.30, -0.108, 0, foot ? 1 : 0.4, 0.076, 0.88, 0x249b91),
    part(foot ? 0 : 0.30, -0.15, -0.43, foot ? 1 : 0.4, 0.1, 0.04, 0x15736f),
    part(foot ? 0 : 0.30, -0.15, 0.43, foot ? 1 : 0.4, 0.1, 0.04, 0x15736f)
  ];
  if (!foot) parts.push(part(-0.18, BED_TOP - 0.017, 0, 0.39, 0.034, 0.67, 0xe8eff1));
  const geometry = mergeGeometries(parts);
  for (const mesh of parts) mesh.dispose();
  geometry.rotateY(Math.PI - bedAngle(direction));
  return geometry;
}

export const bedBlockModels = Object.fromEntries(BED_BLOCK_IDS.map((id, index) => [
  index === 0 ? 'bed' : `bedHalf${index}`,
  { id, material, geometry: bedGeometry(Math.floor(index / 2), index % 2), isOpaque: false }
]));

export function setBedPose(group, direction, active) {
  if (!active) {
    group.rotation.x = 0;
    group.rotation.z = 0;
    return;
  }
  group.rotation.set(0, -bedAngle(direction), -Math.PI / 2, 'YXZ');
}

export class BedPresentation {
  constructor(button) {
    this.prompt = document.getElementById('bed-prompt');
    this.status = document.getElementById('bed-sleep-status');
    this.button = button;
  }

  update(prompt, sleeping, seconds) {
    this.prompt.hidden = !prompt;
    if (prompt && this.prompt.textContent !== prompt) this.prompt.textContent = prompt;
    this.status.hidden = !sleeping;
    if (sleeping) {
      const message = sleeping.trapped
        ? '床被压住，起不来'
        : `天亮倒计时 00:0${Math.max(0, Math.min(3, seconds))}`;
      if (this.status.textContent !== message) this.status.textContent = message;
    }
    if (this.button) {
      this.button.classList.toggle('bed-interact', Boolean(prompt) && !sleeping);
      const label = prompt && !sleeping ? '交互' : '放置';
      if (this.button.getAttribute('aria-label') !== label) this.button.setAttribute('aria-label', label);
    }
  }
}
