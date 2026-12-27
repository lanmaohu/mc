import { Box3, Frustum, Matrix4, Quaternion, Vector3 } from 'three';

// Conservative animation envelopes relative to the ground anchor. For example,
// the fox's path is west of the chest and a meteor's tail is high to the east.
// Bounds are for drawing only. A discovery never depends on camera direction.
const small = [-4,-1,-4, 4,5,4];
const envelopes = {
  fox:    [-9,-1,-2, 2,3,2],
  wings:  [-8,-1,-8, 8,6,8],
  falls:  [-5,-2,-4, 5,10,4],
  geode:  [-6,-1,-6, 6,7,6],
  elder:  [-10,-12,-6, 12,3,7],
  bones:  [-8,-1,-7, 6,7,5],
  cap:    [-14,-30,-11, 13,4,13],
  isle:   [-10,-8,-10, 10,2,10],
  oasis:  [-6,-1,-5, 7,7,6],
  air:    [-3,-1,-2, 3,25,2],
  meteor: [-25,-1,-26, 56,52,2],
  aurora: [-38,-1,-19, 38,28,2],
  bow:    [-2,-1,-23, 31,17,23]
};

export class WonderView {
  frustum = new Frustum();
  matrix = new Matrix4();
  rotation = new Quaternion();
  position = new Vector3();
  box = new Box3();

  // Rebuild immediately on a camera switch, teleport or quick turn instead
  // of waiting for the next animation tick with the wrong geometry.
  changed(camera) {
    return camera !== this.camera || (camera && (
      Math.abs(this.rotation.dot(camera.quaternion)) < .999 ||
      this.position.distanceToSquared(camera.position) > 1));
  }

  update(camera) {
    this.camera = camera;
    if (!camera) return;
    camera.updateWorldMatrix(true,false);
    this.rotation.copy(camera.quaternion);
    this.position.copy(camera.position);
    this.matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
  }

  includes(site,distance) {
    if (!this.camera) return true;
    const {x,y,z,kind} = site;
    const [left,bottom,back,right,top,front] = envelopes[kind] ?? small;
    // Keep a margin for walking and small turns between model refreshes.
    const pad = 1 + distance * .1;
    this.box.min.set(x+left-pad,y+.5+bottom-pad,z+back-pad);
    this.box.max.set(x+right+pad,y+.5+top+pad,z+front+pad);
    return this.frustum.intersectsBox(this.box);
  }
}
