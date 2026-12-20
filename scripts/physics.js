import { crouchGapStep, inspectCrouchGap } from './crouchRules.js';
import { CARPET_BLOCK_ID, CARPET_TOP } from './carpetRules.js';
import * as THREE from 'three';
import { blocks, isSolidBlockId } from './blocks';
import { BED_TOP, isBedBlock } from './bedBlocks.js';
import { Player } from './player';
import { WorldChunk } from './worldChunk';

function blockTopOffset(id) {
  if (id === CARPET_BLOCK_ID) return CARPET_TOP;
  return isBedBlock(id) ? BED_TOP : 0.5;
}

const collisionMaterial = new THREE.MeshBasicMaterial({
  color: 0xff0000,
  transparent: true,
  opacity: 0.2
});
const collisionGeometry = new THREE.BoxGeometry(1.001, 1.001, 1.001);

const contactMaterial = new THREE.MeshBasicMaterial({ wireframe: true, color: 0x00ff00 });
const contactGeometry = new THREE.SphereGeometry(0.05, 6, 6);

export class Physics {
  // Acceleration due to gravity
  gravity = 32;

  // Physic simulation rate
  simulationRate = 250;
  stepSize = 1 / this.simulationRate;
  // Accumulator to keep track of leftover dt
  accumulator = 0;
  #crouchOrigin = new THREE.Vector3();
  #crouchCrossing = null;

  // 自动走上 1 格台阶（2 格及以上依然需要跳跃或搭方块）
  autoStep = true;

  constructor(scene) {
    this.helpers = new THREE.Group();
    this.helpers.visible = false;
    scene.add(this.helpers);
  }

  /**
   * Moves the physics simulation forward in time by 'dt'
   * @param {number} dt 
   * @param {Player} player
   * @param {WorldChunk} world
   */
  update(dt, player, world) {
    this.accumulator += dt;
    while (this.accumulator >= this.stepSize) {
      const onLadder = this.#isPlayerOnLadder(player, world);
      player.onLadder = onLadder;
      const canCrossGap = player.isCrouching && player.isActive && (player.onGround || this.#crouchCrossing) &&
        !onLadder && !player.holdingJump && player.velocity.y <= 0 &&
        !(player.knockbackVelocity?.lengthSq() > 0.0001);
      if (canCrossGap) this.#crouchOrigin.copy(player.position);
      if (onLadder) {
        if (player.holdingJump || player.input.z > 0.5) {
          player.velocity.y = 4.6;
        } else if (player.input.z < -0.5) {
          player.velocity.y = -3.8;
        } else {
          player.velocity.y = 0;
        }
      } else {
        player.velocity.y -= this.gravity * this.stepSize;
      }
      player.applyInputs(this.stepSize);
      const crossing = canCrossGap ? this.#continueCrouchCrossing(player, world) : null;
      this.#crouchCrossing = crossing;
      this.detectCollisions(player, world);
      if (crossing) player.onGround = true;
      this.accumulator -= this.stepSize;
    }
  }

  #continueCrouchCrossing(player, world) {
    const previous = this.#crouchOrigin;
    const crossing = crouchGapStep(previous, player.position, this.#crouchCrossing);
    if (!crossing) return null;

    const readTop = (x, y, z) => {
      const block = world.getBlock(x, y, z);
      if (!block) return undefined;
      return isSolidBlockId(block.id) ? y + blockTopOffset(block.id) : null;
    };
    const surface = inspectCrouchGap(crossing, readTop, previous.y - player.height);
    if (surface === null) return null;

    const eyeY = surface + player.height;
    const { axis, start, direction } = crossing;
    const gap = start + direction;
    const farBank = gap + direction;
    const next = player.position;
    const gapX = axis === 'x' ? gap : next.x;
    const gapZ = axis === 'z' ? gap : next.z;
    const farX = axis === 'x' ? farBank : next.x;
    const farZ = axis === 'z' ? farBank : next.z;
    if (!this.#canPlayerFitAt(player, world, next.x, eyeY, next.z, true) ||
        !this.#canPlayerFitAt(player, world, gapX, eyeY, gapZ, true) ||
        !this.#canPlayerFitAt(player, world, farX, eyeY, farZ, true)) return null;

    player.position.y = eyeY;
    player.velocity.y = 0;
    return crossing;
  }

  /**
   * Main function for collision detection
   */
  detectCollisions(player, world) {
    const wasOnGround = player.onGround;
    player.onGround = false;
    if (this.helpers.children.length > 0) this.helpers.clear();

    const candidates = this.broadPhase(player, world);
    const collisions = this.narrowPhase(candidates, player);

    if (collisions.length > 0) {
      this.resolveCollisions(collisions, player, world, wasOnGround);
    }
  }

  /**
   * Performs a rough search against the world to return all
   * possible blocks the player may be colliding with
   * @returns {{ id: number, instanceId: number }[]}
   */
  broadPhase(player, world) {
    const candidates = [];

    // Get the block extents of the player
    const minX = Math.floor(player.position.x - player.radius);
    const maxX = Math.ceil(player.position.x + player.radius);
    const minY = Math.floor(player.position.y - player.height);
    const maxY = Math.ceil(player.position.y);
    const minZ = Math.floor(player.position.z - player.radius);
    const maxZ = Math.ceil(player.position.z + player.radius);

    // Loop through all blocks next to the block the center of the player is in
    // If they aren't empty, then they are a possible collision candidate
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          const blockId = world.getBlock(x, y, z)?.id;
          if (isSolidBlockId(blockId)) {
            const block = { x, y, z, top: y + blockTopOffset(blockId) };
            candidates.push(block);
            this.addCollisionHelper(block);
          }
        }
      }
    }

    //console.log(`Broadphase Candidates: ${candidates.length}`);

    return candidates;
  }

  /**
   * Narrows down the blocks found in the broad-phase to the set
   * of blocks the player is actually colliding with
   * @param {{ id: number, instanceId: number }[]} candidates 
   * @returns 
   */
  narrowPhase(candidates, player) {
    const collisions = [];

    for (const block of candidates) {
      // Get the point on the block that is closest to the center of the player's bounding cylinder
      const closestPoint = {
        x: Math.max(block.x - 0.5, Math.min(player.position.x, block.x + 0.5)),
        y: Math.max(block.y - 0.5, Math.min(player.position.y - (player.height / 2), block.top ?? block.y + 0.5)),
        z: Math.max(block.z - 0.5, Math.min(player.position.z, block.z + 0.5))
      };

      // Get distance along each axis between closest point and the center
      // of the player's bounding cylinder
      const dx = closestPoint.x - player.position.x;
      const dy = closestPoint.y - (player.position.y - (player.height / 2));
      const dz = closestPoint.z - player.position.z;

      if (this.pointInPlayerBoundingCylinder(closestPoint, player)) {
        // Compute the overlap between the point and the player's bounding
        // cylinder along the y-axis and in the xz-plane
        const overlapY = (player.height / 2) - Math.abs(dy);
        const overlapXZ = player.radius - Math.sqrt(dx * dx + dz * dz);

        // Compute the normal of the collision (pointing away from the contact point)
        // and the overlap between the point and the player's bounding cylinder
        let normal, overlap;
        if (overlapY < overlapXZ) {
          normal = new THREE.Vector3(0, dy === 0 ? 1 : -Math.sign(dy), 0);
          overlap = overlapY;
          if (normal.y > 0) {
            player.onGround = true;
          }
        } else {
          normal = new THREE.Vector3(-dx, 0, -dz).normalize();
          overlap = overlapXZ;
        }

        collisions.push({
          block,
          contactPoint: closestPoint,
          normal,
          overlap
        });

        this.addContactPointerHelper(closestPoint);
      }
    }

    //console.log(`Narrowphase Collisions: ${collisions.length}`);

    return collisions;
  }

  #isSolidBlock(world, bx, by, bz) {
    const id = world.getBlock(bx, by, bz)?.id;
    return isSolidBlockId(id);
  }

  #isPlayerOnLadder(player, world) {
    const minX = Math.round(player.position.x - 0.35);
    const maxX = Math.round(player.position.x + 0.35);
    const minY = Math.round(player.position.y - player.height + 0.2);
    const maxY = Math.round(player.position.y - 0.2);
    const minZ = Math.round(player.position.z - 0.35);
    const maxZ = Math.round(player.position.z + 0.35);

    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          if (world.getBlock(bx, by, bz)?.id === blocks.ladder.id) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * 检测玩家圆柱包围盒移动到 (x, posY, z) 时是否能容纳（无头顶/身体穿模阻挡）
   */
  #canPlayerFitAt(player, world, x, posY, z, requireLoaded = false) {
    const minX = Math.floor(x - player.radius);
    const maxX = Math.ceil(x + player.radius);
    const minY = Math.floor(posY - player.height);
    const maxY = Math.ceil(posY);
    const minZ = Math.floor(z - player.radius);
    const maxZ = Math.ceil(z + player.radius);
    const centerY = posY - player.height / 2;

    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          const blockId = world.getBlock(bx, by, bz)?.id;
          if (requireLoaded && blockId === undefined) return false;
          if (!isSolidBlockId(blockId)) continue;
          const cx = Math.max(bx - 0.5, Math.min(x, bx + 0.5));
          const cy = Math.max(by - 0.5, Math.min(centerY, by + blockTopOffset(blockId)));
          const cz = Math.max(bz - 0.5, Math.min(z, bz + 0.5));

          const dx = cx - x;
          const dy = cy - centerY;
          const dz = cz - z;
          if (Math.abs(dy) < player.height / 2 - 0.02 && dx * dx + dz * dz < player.radius * player.radius - 0.001) {
            return false;
          }
        }
      }
    }
    return true;
  }

  /**
   * Resolves each of the collisions found in the narrow-phase
   * @param {*} collisions 
   * @param {Player} player
   * @param {WorldChunk} world
   * @param {boolean} wasOnGround
   */
  resolveCollisions(collisions, player, world, wasOnGround = false) {
    // Resolve the collisions in order of the smallest overlap to the largest
    collisions.sort((a, b) => a.overlap - b.overlap);

    for (const collision of collisions) {
      // We need to re-check if the contact point is inside the player bounding
      // cylinder for each collision since the player position is updated after
      // each collision is resolved
      if (!this.pointInPlayerBoundingCylinder(collision.contactPoint, player)) continue;

      // 1 格台阶自动迈步：站在地面并主动移动时，遇到高 <= 1 格且上方 2 格无遮挡的台阶直接走上去
      if (
        this.autoStep &&
        world &&
        collision.normal.y === 0 &&
        (wasOnGround || player.onGround) &&
        (player.input.x !== 0 || player.input.z !== 0)
      ) {
        const playerFeetY = player.position.y - player.height;
        const blockTopY = collision.block.top ?? (collision.block.y + 0.5);
        const stepHeight = blockTopY - playerFeetY;

        if (stepHeight > 0.05 && stepHeight <= 1.05) {
          const above1 = this.#isSolidBlock(world, collision.block.x, collision.block.y + 1, collision.block.z);
          const above2 = this.#isSolidBlock(world, collision.block.x, collision.block.y + 2, collision.block.z);
          if (!above1 && !above2) {
            const targetPosY = blockTopY + player.height + 0.001;
            if (this.#canPlayerFitAt(player, world, player.position.x, targetPosY, player.position.z)) {
              player.position.y = targetPosY;
              player.velocity.y = Math.max(0, player.velocity.y);
              player.onGround = true;
              continue;
            }
          }
        }
      }

      // Adjust position of player so the block and player are no longer overlapping
      let deltaPosition = collision.normal.clone();
      deltaPosition.multiplyScalar(collision.overlap);
      player.position.add(deltaPosition);

      // Get the magnitude of the player's velocity along the collision normal
      let magnitude = player.worldVelocity.dot(collision.normal);
      // Remove that part of the velocity from the player's velocity
      let velocityAdjustment = collision.normal.clone().multiplyScalar(magnitude);

      // Apply the velocity to the player
      player.applyWorldDeltaVelocity(velocityAdjustment.negate());

      // 防止击退速度把玩家继续推入墙体
      if (player.knockbackVelocity && collision.normal.y === 0) {
        const knockDot = player.knockbackVelocity.dot(collision.normal);
        if (knockDot < 0) {
          player.knockbackVelocity.addScaledVector(collision.normal, -knockDot);
        }
      }
    }
  }

  /**
   * Returns true if the point 'p' is inside the player's bounding cylinder
   * @param {{ x: number, y: number, z: number }} p 
   * @param {Player} player 
   * @returns {boolean}
   */
  pointInPlayerBoundingCylinder(p, player) {
    const dx = p.x - player.position.x;
    const dy = p.y - (player.position.y - (player.height / 2));
    const dz = p.z - player.position.z;
    const r_sq = dx * dx + dz * dz;

    // Check if contact point is inside the player's bounding cylinder
    return (Math.abs(dy) < player.height / 2) && (r_sq < player.radius * player.radius);
  }

  /**
   * Visualizes the block the player is colliding with
   * @param {THREE.Object3D} block 
   */
  addCollisionHelper(block) {
    if (!this.helpers.visible) return;
    const blockMesh = new THREE.Mesh(collisionGeometry, collisionMaterial);
    blockMesh.position.copy(block);
    this.helpers.add(blockMesh);
  }

  /**
   * Visualizes the contact at the point 'p'
   * @param {{ x, y, z }} p 
   */
  addContactPointerHelper(p) {
    if (!this.helpers.visible) return;
    const contactMesh = new THREE.Mesh(contactGeometry, contactMaterial);
    contactMesh.position.copy(p);
    this.helpers.add(contactMesh);
  }
}