import { chatLength } from '../chatRules.js';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_DEFAULT_COUNT,
  HARVEST_MAX_COUNT
} from './harvestRules.js';

export const FEIYU_MATERIALS = Object.freeze([
  'tree', 'stone', 'dirt', 'sand', 'snow', 'glowstone'
]);

export const FEIYU_MATERIAL_NAMES = Object.freeze({
  tree: '原木',
  stone: '石头',
  dirt: '泥土',
  sand: '沙子',
  snow: '雪块',
  glowstone: '萤石'
});

export const FEIYU_TEMPLATES = Object.freeze([
  'house', 'tower', 'bridge', 'stairs', 'wall', 'heart'
]);

export const FEIYU_TEMPLATE_NAMES = Object.freeze({
  house: '小屋',
  tower: '高塔',
  bridge: '桥梁',
  stairs: '楼梯',
  wall: '围墙',
  heart: '爱心'
});

export const FEIYU_SPECIES = Object.freeze([
  'pig', 'cow', 'chicken', 'sheep'
]);

export const FEIYU_MAX_PLAN_STEPS = 5;
export const MAX_BUILD_BLOCKS = 180;
export const MAX_INPUT_LENGTH = 160;

export const FEIYU_QUICK_COMMANDS = Object.freeze([
  { id: 'house', label: '盖个小木屋', text: '在我前面用原木盖个小木屋' },
  { id: 'tower', label: '造座石塔', text: '在我前面用石头造座高塔' },
  { id: 'bridge', label: '搭座桥', text: '在我前面搭一座木桥' },
  { id: 'stairs', label: '铺条楼梯', text: '在我前面铺一条石楼梯' },
  { id: 'heart', label: '造个爱心', text: '在我前面用萤石造个爱心' },
  { id: 'attack_mob', label: '打最近怪物', text: '去攻击最近的怪物' },
  { id: 'attack_animal', label: '去打动物', text: '去攻击附近的动物' },
  { id: 'follow', label: '跟我走', text: '跟着我走' },
  { id: 'stay', label: '原地待命', text: '原地待命别动' },
  { id: 'undo_build', label: '撤回建筑', text: '撤回刚才盖的建筑' }
].map(command => Object.freeze(command)));

const MODES = ['solo', 'freeplay', 'survival'];
const ANCHORS = ['player_front', 'feiyu_front'];
const TARGET_KINDS = ['mob', 'animal', 'player'];
const SIMPLE_ACTIONS = [
  'follow', 'stay', 'guard', 'undo_build', 'pause', 'resume', 'status'
];
const REPEATABLE_ACTIONS = new Set(['attack', 'build', 'gather', 'skip']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TARGET_ID_PATTERN = /^[\w:-]{1,64}$/;

const DEFAULT_MATERIALS = Object.freeze({
  house: 'tree',
  tower: 'stone',
  bridge: 'tree',
  stairs: 'stone',
  wall: 'stone',
  heart: 'glowstone'
});

const TEMPLATE_PATTERNS = [
  [/楼梯|台阶/u, 'stairs'],
  [/爱心|心/u, 'heart'],
  [/围墙|墙/u, 'wall'],
  [/桥/u, 'bridge'],
  [/塔/u, 'tower'],
  [/屋|房|家/u, 'house']
];

const MATERIAL_PATTERNS = [
  [/萤石|亮|灯/u, 'glowstone'],
  [/原木|木|树/u, 'tree'],
  [/石/u, 'stone'],
  [/泥|土/u, 'dirt'],
  [/沙/u, 'sand'],
  [/雪/u, 'snow']
];

const UNSUPPORTED_REQUEST =
  /炸山|炸掉|爆破|炸弹|核弹|核武|火箭|导弹|法拉利|跑车|汽车|飞机|航母|钻石|写代码|编程|删(?:除|掉)?.*存档|清空.*存档|删除世界|刷物品|无限物资|开挂|作弊|TNT/iu;

// Share the combat vocabulary between direct and 把/将 constructions.
const COMBAT_VERB =
  /(?:攻击|收拾|干掉|击杀|打死|打败|打掉|砍|揍|咬|杀|打(?![印字算开折包车卡架孔捞造点]|招呼|个招呼|听|扰|扮|电话))/u;
const ATTACK_INTENT = new RegExp(
  String.raw`^${COMBAT_VERB.source}`,
  'u'
);
const FRONTED_ATTACK = new RegExp(
  String.raw`^[把将]\s*(.+?)\s*${COMBAT_VERB.source}(?:一下|一顿|了)?[吧啊呀]?$`,
  'u'
);

// Reject the entire message before any sequencing words can expose a
// command embedded in a quotation, log entry or other reported text.
const METATEXT_PREFIX =
  /^(?:["'`“‘「『《]|(?:大?肥鱼\s*)?(?:请你?\s*)?(?:帮我\s*)?(?:打印|输出|写着|显示|日志|记录|引用|标题|备注|转述|复述|聊天记录|系统消息|(?:[我你他她它]|有人)?(?:刚才|刚刚)?说)(?:\s*[:：])?|(?:文本|内容|消息|提示|系统|台词|命令|示例|例子)\s*[:：])/u;

const METATEXT_HEADER =
  /(?:系统)?(?:打印|输出|写着|写|显示|日志|记录|引用|标题|备注|提示|文本|消息)\s*[:：]/u;
const METATEXT_WRAPPERS =
  /^(?:(?:大?肥鱼|请你?|麻烦你?|劳驾|帮我|快点?|去|先|再|然后|接下来|接着|之后|最后|并且)[\s，,、:：]*)+/u;

// 不 also covers 不要, 不许, 不能, 不准, 不可以 and 不再.
const ATTACK_NEGATION = /禁止|别|不|莫|勿/u;

// Decimal points and sequencing words never end a prohibition. Corrections
// must begin an independent clause, not be embedded in a prohibition.
const SENTENCE_BOUNDARY = /[。！？；;\n]+/u;
const CORRECTION_PREFIX = /^(?:而是|改为|改去|换成)\s*/u;
const INDEPENDENT_SEPARATOR = /[，,、]/u;
const COMMAND_SEPARATOR =
  /(?:然后|接下来|接着(?!\s*[采干]\s*吧?\s*(?:$|[，,、?!~～]))|之后|最后|并且|再|[，,、]+)/u;

// Only complete target phrases may omit the combat verb.
const SHORT_ATTACK_TARGET =
  /^(?:(?:最近|附近)的?)?(?:怪物?|僵尸|巡逻兵?|弓手|骷髅|铁甲怪?|动物|小?[猪牛鸡羊])$/u;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function boundedString(value, limit = 32) {
  if (typeof value !== 'string') return '';

  return value
    .slice(0, limit * 2)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '')
    .trim()
    .slice(0, limit);
}

function inventoryCount(value) {
  if (!Number.isFinite(value)) return 0;

  return Math.max(
    0,
    Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))
  );
}

function positionOf(entity) {
  return entity?.position ?? entity?.pos ?? entity;
}

function cleanPosition(entity) {
  const position = positionOf(entity);

  return {
    x: finite(position?.x),
    y: finite(position?.y),
    z: finite(position?.z)
  };
}

function validTargetId(value) {
  return typeof value === 'string' && TARGET_ID_PATTERN.test(value);
}

function cleanTargetId(value) {
  const id = Number.isSafeInteger(value) ? String(value) : value;
  return validTargetId(id) ? id : null;
}

// Shared by snapshot generation, local selection and live execution.
// Position is deliberately not required here: summarized entities may only
// carry a distance, whereas the executor additionally requires coordinates.
export function isEntityAlive(entity) {
  return Boolean(
    entity &&
    typeof entity === 'object' &&
    !entity.dead &&
    entity.state !== 'dead' &&
    entity.isDead !== true &&
    entity.alive !== false &&
    !(Number.isFinite(entity.hp) && entity.hp <= 0) &&
    !(Number.isFinite(entity.health) && entity.health <= 0)
  );
}

function entityDistance(entity, origin) {
  if (Number.isFinite(entity?.dist)) return entity.dist;
  if (Number.isFinite(entity?.distance)) return entity.distance;

  const position = positionOf(entity);

  if (![position?.x, position?.y, position?.z].every(Number.isFinite)) {
    return Infinity;
  }

  return Math.hypot(
    position.x - origin.x,
    position.y - origin.y,
    position.z - origin.z
  );
}

function summarizeNearby(entries, kind, origin) {
  if (!Array.isArray(entries)) return [];

  // Keep only the six closest candidates while scanning.
  const nearest = [];

  for (const entity of entries) {
    if (!isEntityAlive(entity)) continue;

    const id = cleanTargetId(entity.id);
    const dist = entityDistance(entity, origin);

    if (!id || !Number.isFinite(dist) || dist < 0 || dist > 20) continue;
    if (kind === 'animal' && !FEIYU_SPECIES.includes(entity.species)) {
      continue;
    }

    const fallbackName = kind === 'animal'
      ? ANIMAL_RULES[entity.species].name
      : kind === 'player' ? '玩家' : '怪物';

    const item = {
      id,
      name: boundedString(entity.name) || fallbackName,
      dist
    };

    if (kind === 'animal') item.species = entity.species;

    nearest.push(item);
    nearest.sort((a, b) => a.dist - b.dist);

    if (nearest.length > 6) nearest.pop();
  }

  return nearest.map(item => ({
    ...item,
    dist: Math.round(item.dist)
  }));
}

export function summarizeContext(snapshot = {}) {
  const input = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const playerInput = input.player ?? input.playerPos;
  const playerPosition = cleanPosition(playerInput);
  const feiyuInput = input.feiyu ?? input.feiyuPos;
  const nearby = input.nearby ?? {};
  const inventory = input.inventory ?? {};

  return {
    mode: MODES.includes(input.mode) ? input.mode : 'solo',
    friendlyFire: input.friendlyFire === true,
    feiyu: feiyuInput && typeof feiyuInput === 'object'
      ? {
          ...cleanPosition(feiyuInput),
          hp: Math.max(0, finite(feiyuInput.hp)),
          mode: boundedString(feiyuInput.mode, 24) || 'idle',
          busy: feiyuInput.busy === true
        }
      : null,
    player: {
      ...playerPosition,
      yaw: finite(playerInput?.yaw, finite(input.playerYaw))
    },
    nearby: {
      mobs: summarizeNearby(
        nearby.mobs ?? input.mobs,
        'mob',
        playerPosition
      ),
      animals: summarizeNearby(
        nearby.animals ?? input.animals,
        'animal',
        playerPosition
      ),
      players: summarizeNearby(
        nearby.players ?? input.players,
        'player',
        playerPosition
      )
    },
    inventory: {
      tree: inventoryCount(inventory.tree),
      stone: inventoryCount(inventory.stone),
      dirt: inventoryCount(inventory.dirt),
      sand: inventoryCount(inventory.sand)
    },
    canUndo: input.canUndo === true
  };
}

// Read descriptors rather than property values. An untrusted plan must not
// get to run getters while it is being validated.
function readRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  if (Object.getPrototypeOf(value) !== Object.prototype) return null;

  const result = Object.create(null);

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) return null;

    const descriptor = Object.getOwnPropertyDescriptor(value, key);

    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      return null;
    }

    result[key] = descriptor.value;
  }

  return result;
}

// Array.length is the only permitted non-enumerable array property.
// Reject holes, custom properties, symbols, accessors and array subclasses.
function readArray(value, minLength, maxLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    return null;
  }

  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;

  if (!Number.isInteger(length) || length < minLength || length > maxLength) {
    return null;
  }

  if (Reflect.ownKeys(value).length !== length + 1) return null;

  const result = [];

  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));

    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      return null;
    }

    result.push(descriptor.value);
  }

  return result;
}

function onlyKeys(record, allowed) {
  return Object.keys(record).every(key => allowed.includes(key));
}

function validSpeech(value, allowEmpty) {
  if (typeof value !== 'string' || value.length > 4096) return false;

  const length = chatLength(value);
  const outerWhitespace = value.length - value.trim().length;

  return (allowEmpty || length > 0) && length + outerWhitespace <= 120;
}

function normalizeCoordinate(value) {
  const coordinates = readArray(value, 3, 3);

  if (!coordinates || !coordinates.every(Number.isInteger)) return null;

  const [x, y, z] = coordinates;

  if (x < -8 || x > 8 || y < 0 || y > 12 || z < -8 || z > 8) {
    return null;
  }

  return [x, y, z];
}

function normalizeOperation(raw) {
  const operation = readRecord(raw);
  if (!operation) return null;

  const hasMaterial = Object.hasOwn(operation, 'material');

  if (hasMaterial && !FEIYU_MATERIALS.includes(operation.material)) {
    return null;
  }

  let normalized;

  if (operation.op === 'voxel') {
    if (!onlyKeys(operation, ['op', 'at', 'material'])) return null;

    const at = normalizeCoordinate(operation.at);
    if (!at) return null;

    normalized = { op: 'voxel', at };
  } else if (['box', 'hollow_box', 'line'].includes(operation.op)) {
    if (!onlyKeys(operation, ['op', 'from', 'to', 'material'])) return null;

    const from = normalizeCoordinate(operation.from);
    const to = normalizeCoordinate(operation.to);

    if (!from || !to) return null;

    normalized = { op: operation.op, from, to };
  } else {
    return null;
  }

  if (hasMaterial) normalized.material = operation.material;
  return normalized;
}

function normalizeBuild(record) {
  if (!record) return null;

  if (Object.hasOwn(record, 'action') && record.action !== 'build') {
    return null;
  }

  const anchor = Object.hasOwn(record, 'anchor')
    ? record.anchor
    : 'player_front';

  if (!ANCHORS.includes(anchor)) return null;

  if (Object.hasOwn(record, 'template')) {
    if (!onlyKeys(record, ['action', 'template', 'material', 'size', 'anchor'])) {
      return null;
    }

    if (!FEIYU_TEMPLATES.includes(record.template)) return null;
    if (!FEIYU_MATERIALS.includes(record.material)) return null;

    const size = Object.hasOwn(record, 'size') ? record.size : 5;

    if (!Number.isInteger(size) || size < 3 || size > 9) return null;

    return {
      action: 'build',
      template: record.template,
      material: record.material,
      size,
      anchor
    };
  }

  if (!onlyKeys(record, ['action', 'ops', 'material', 'anchor'])) return null;

  const material = Object.hasOwn(record, 'material')
    ? record.material
    : 'stone';

  if (!FEIYU_MATERIALS.includes(material)) return null;

  const operations = readArray(record.ops, 1, 24);
  if (!operations) return null;

  const ops = [];

  for (const rawOperation of operations) {
    const operation = normalizeOperation(rawOperation);
    if (!operation) return null;

    ops.push(operation);
  }

  return { action: 'build', ops, material, anchor };
}

export function validateBuildSpec(raw) {
  try {
    return normalizeBuild(readRecord(raw));
  } catch {
    return null;
  }
}

function normalizeAction(raw) {
  const record = readRecord(raw);
  if (!record || typeof record.action !== 'string') return null;

  const { action } = record;

  if (SIMPLE_ACTIONS.includes(action)) {
    return onlyKeys(record, ['action']) ? { action } : null;
  }

  if (action === 'gather') {
    if (!onlyKeys(record, ['action', 'resource', 'count'])) return null;
    if (!HARVEST_RESOURCES.includes(record.resource)) return null;

    const count = Object.hasOwn(record, 'count')
      ? record.count
      : HARVEST_DEFAULT_COUNT;

    if (!Number.isSafeInteger(count) || count < 1 || count > HARVEST_MAX_COUNT) {
      return null;
    }

    return { action, resource: record.resource, count };
  }

  if (action === 'skip') {
    if (!onlyKeys(record, ['action', 'resource'])) return null;
    if (!Object.hasOwn(record, 'resource')) return { action };
    if (!HARVEST_RESOURCES.includes(record.resource)) return null;

    return { action, resource: record.resource };
  }

  if (action === 'chat') {
    if (!onlyKeys(record, ['action', 'text'])) return null;
    if (!validSpeech(record.text, false)) return null;

    return { action, text: record.text };
  }

  if (action === 'attack') {
    if (!onlyKeys(record, ['action', 'targetKind', 'targetId', 'species'])) {
      return null;
    }

    if (!TARGET_KINDS.includes(record.targetKind)) return null;

    const result = { action, targetKind: record.targetKind };

    if (Object.hasOwn(record, 'targetId')) {
      if (!validTargetId(record.targetId)) return null;
      result.targetId = record.targetId;
    }

    if (Object.hasOwn(record, 'species')) {
      if (record.targetKind !== 'animal') return null;
      if (!FEIYU_SPECIES.includes(record.species)) return null;
      result.species = record.species;
    }

    return result;
  }

  if (action === 'build') return normalizeBuild(record);

  return null;
}

export function validateFeiyuPlan(raw) {
  try {
    const record = readRecord(raw);

    if (!record || !onlyKeys(record, ['reply', 'plan'])) return null;
    if (!validSpeech(record.reply, true)) return null;

    const actions = readArray(record.plan, 0, FEIYU_MAX_PLAN_STEPS);
    if (!actions) return null;

    const plan = [];
    const seen = new Set();

    for (const rawAction of actions) {
      const action = normalizeAction(rawAction);

      if (!action || seen.has(action.action)) return null;

      // Attacks, builds, gathers and skips may repeat within a plan.
      // All other actions, including pause, resume and status, are singletons.
      if (!REPEATABLE_ACTIONS.has(action.action)) seen.add(action.action);
      plan.push(action);
    }

    return { reply: record.reply, plan };
  } catch {
    return null;
  }
}

function localResult(reply, plan = []) {
  const validated = validateFeiyuPlan({ reply, plan });

  return {
    ...(validated ?? {
      reply: '咕噜？肥鱼脑袋转不过来了，换个简单点的说法吧～',
      plan: []
    }),
    source: 'local'
  };
}

function closestMention(entries, predicate = () => true) {
  if (!Array.isArray(entries)) return null;

  let closest = null;
  let closestDistance = Infinity;

  for (const entry of entries) {
    if (!isEntityAlive(entry) || !predicate(entry)) continue;
    if (!cleanTargetId(entry.id)) continue;

    const distance = entry.dist ?? entry.distance;
    const hasDistance = Number.isFinite(distance);

    if (hasDistance && (distance < 0 || distance > 20)) continue;

    if (!closest || (hasDistance && distance < closestDistance)) {
      closest = entry;
      closestDistance = hasDistance ? distance : Infinity;
    }
  }

  return closest;
}

function attackAction(targetKind, target, species) {
  const result = { action: 'attack', targetKind };
  const id = cleanTargetId(target?.id);

  if (id) result.targetId = id;
  if (species) result.species = species;

  return result;
}

function detectMaterial(text, template) {
  const explicit = text.match(
    /(?:用|拿|使用)(萤石|原木|木|树|石头?|泥土?|土|沙子?|雪块?|亮|灯)/u
  );

  const materialText = explicit?.[1] ?? text;

  for (const [pattern, material] of MATERIAL_PATTERNS) {
    if (pattern.test(materialText)) return material;
  }

  return DEFAULT_MATERIALS[template];
}

function detectSize(text) {
  const explicit = text.match(/(\d+)\s*(?:格|层)/u);

  if (explicit) {
    return Math.max(3, Math.min(9, Number(explicit[1])));
  }

  const description = text.replace(/大肥鱼/gu, '');

  if (/大/u.test(description)) return 7;
  if (/小/u.test(description)) return 4;

  return 5;
}

const HARVEST_WORDS = new Map(
  Object.entries({
    tree: ['原木', '木头', '木材', '树', '木'],
    stone: ['石头', '石块', '岩石', '石'],
    dirt: ['泥土', '土块', '土'],
    sand: ['沙子', '细沙', '砂', '沙'],
    coal: ['煤炭', '煤矿', '煤块', '煤'],
    iron: ['铁矿', '铁矿石', '铁块', '铁']
  }).flatMap(([resource, words]) => words.map(word => [word, resource]))
);

const GATHER_VERB = /^(?:采集?|砍伐?|伐|收集|挖掘?|找|弄|搞|来|要)/u;
const RARE_HARVEST = /钻石|紫水晶|幸运方块|雷击木|萤石/u;
const GLOWSTONE_BUILD_MATERIAL = /(?:使用|用|拿)萤石(?=来?[建造盖搭铺做砌])/gu;
const HARVEST_AMOUNT = /([0-9零〇一二两三四五六七八九十百]+)[个块棵根颗份组]?/u;

function taskCommand(text) {
  return text
    .replace(/\s+/gu, '')
    .replace(/^(?:大?肥鱼|请你?|麻烦你?|先|帮我|给我|快点?|去|我想|我)+/u, '')
    .replace(/[吧呀啊~～?!.]+$/u, '');
}

function harvestCount(raw) {
  if (!raw) return HARVEST_DEFAULT_COUNT;
  if (/^\d+$/u.test(raw)) return Math.min(Number(raw), HARVEST_MAX_COUNT);

  // A single digit directly after 百 denotes tens in colloquial speech:
  // 一百五 means 一百五十, whereas 一百零五 explicitly denotes 105.
  const text = raw
    .replace(/两/gu, '二')
    .replace(/〇/gu, '零')
    .replace(/百([一二三四五六七八九])$/u, '百$1十');
  const parts =
    /^(?:([一二三四五六七八九])百)?(?:([一二三四五六七八九])?十|零)?([一二三四五六七八九])?$/u.exec(text);

  if (!parts) return null;

  const digit = value => value ? '零一二三四五六七八九'.indexOf(value) : 0;
  const hundreds = digit(parts[1]) * 100;
  const tens = text.includes('十') ? digit(parts[2] ?? '一') * 10 : 0;
  const units = digit(parts[3]);

  return Math.min(hundreds + tens + units, HARVEST_MAX_COUNT);
}

function parseSkipCommand(command) {
  const match =
    /^(?:跳过(?:采集?)?|(?:不要|别|不)采集?)(.*?)(?:了)?$/u.exec(command);

  if (!match) return null;
  if (!match[1]) return { action: 'skip' };

  const resource = HARVEST_WORDS.get(match[1]);
  return resource ? { action: 'skip', resource } : null;
}

function parseQueueCommand(text) {
  const command = taskCommand(text);

  if (/^(?:停一下|暂停(?:任务)?|歇会儿?|等一下)$/u.test(command)) {
    return { action: 'pause' };
  }

  if (/^(?:继续(?:任务)?|接着采|接着干|恢复任务)$/u.test(command)) {
    return { action: 'resume' };
  }

  if (/^(?:(?:你)?(?:现在)?采了多少|进度怎么样|任务进度|采完了吗|干到哪了)$/u.test(command)) {
    return { action: 'status' };
  }

  const skip = parseSkipCommand(command);
  if (skip) return skip;

  const verb = GATHER_VERB.exec(command);
  if (!verb) return null;

  const object = command.slice(verb[0].length)
    .replace(/^(?:一下|一些|一点儿?|些|点)/u, '');

  const amount = HARVEST_AMOUNT.exec(object);

  // Permit both 采集30个原木 and 采集原木30个, but do not extract
  // numbers from arbitrary prose or silently turn fractions into integers.
  if (amount && amount.index !== 0 &&
      amount.index + amount[0].length !== object.length) {
    return null;
  }

  const word = amount
    ? object.slice(0, amount.index) + object.slice(amount.index + amount[0].length)
    : object;

  const resource = HARVEST_WORDS.get(word);
  if (!resource) return null;

  const count = harvestCount(amount?.[1]);
  if (!Number.isSafeInteger(count) || count < 1) return null;

  return { action: 'gather', resource, count };
}

const COMMAND_PREFIX =
  /^(?:大?肥鱼\s*)?(?:请你?\s*)?(?:帮我\s*)?(?:快\s*)?(?:去\s*)?/u;
const OBJECT_PREFIX =
  /^(?:一下\s*)?(?:最近的|那个(?!\s*(?:玩家|队友|名叫|叫)))?\s*/u;
const PLAYER_PREFIX =
  /^(?:[那这][个位]\s*)?(?:玩家|队友)\s*/u;
const NAMED_PLAYER =
  /^(?:[那这][个位]\s*)?(?:名叫|叫)\s*(.*?)\s*的\s*(?:[那这][个位]\s*)?(?:玩家|队友)/u;

// Strip recognized command prefixes before applying the verb boundary.
// In particular, 去攻击小明 is affirmative but 练习攻击小明 is not.
function attackObject(text) {
  const command = text.replace(COMMAND_PREFIX, '');
  const fronted = FRONTED_ATTACK.exec(command);
  const direct = ATTACK_INTENT.exec(command);
  if (!fronted && !direct) return '';

  const object = fronted
    ? fronted[1]
    : command.slice(direct.index + direct[0].length);

  const target = object.trim().replace(OBJECT_PREFIX, '');

  // Qualified names are literal operands, not landmarks or sentence
  // particles. Never strip a nonempty name down to a generic player.
  if (PLAYER_PREFIX.test(target)) return target;

  const named = NAMED_PLAYER.exec(target);
  if (named) {
    const suffix = target.slice(named[0].length);
    return /^\s*(?:一下|一顿|一拳)?[吧呀啊]?[.？?~～]?$/u.test(suffix)
      ? named[0]
      : target;
  }

  // In 攻击小明旁边的怪物, 小明 is a landmark, not the target.
  return target
    .split(/(?:旁边|身边|附近|后面|前面)的/u)
    .at(-1)
    .trim()
    .replace(OBJECT_PREFIX, '')
    .replace(/\s*(?:一下|一顿|一拳)?[吧呀啊]?[.？?~～]?$/u, '');
}

// null means an unqualified object. An empty string means a qualified
// but incomplete operand, which must fail closed rather than be retargeted.
function explicitPlayerName(object) {
  // Preserve the existing generic commands 打队友 and 攻击玩家.
  if (object === '玩家' || object === '队友') return null;

  const qualified = PLAYER_PREFIX.exec(object);
  if (qualified) return object.slice(qualified[0].length).trim();

  const named = NAMED_PLAYER.exec(object);
  if (named) return named[0] === object ? named[1].trim() : '';

  // A malformed named operand must not fall through to species matching.
  return /^(?:[那这][个位]\s*)?(?:名叫|叫)/u.test(object) ? '' : null;
}

function playerByName(players, name) {
  if (!name) return null;

  return closestMention(players, entry =>
    boundedString(entry.name) === name
  );
}

// A known prefix name may be followed by a separate command without a
// comma. Do not shorten a name merely because its suffix begins with 最后,
// 再, etc.; the following text must actually introduce another action.
function startsNextCommand(suffix) {
  const separator = COMMAND_SEPARATOR.exec(suffix);
  if (separator?.index !== 0) return false;

  const next = suffix.slice(separator[0].length)
    .trimStart()
    .replace(/^(?:(?:先|再)\s*)+/u, '')
    .replace(COMMAND_PREFIX, '');

  return ATTACK_INTENT.test(next) ||
    SHORT_ATTACK_TARGET.test(next) ||
    parseQueueCommand(next) !== null ||
    /^(?:[把将盖建造搭铺]|用|拿|使用|在|跟我走|跟着我|过来|集合|保护我|守卫|护卫|挡着|停下|别动|原地|待命|等我|撤回|撤销|拆掉刚才)/u.test(next);
}

// Find the protected operand before looking for ANY command separator.
// A named construction has an explicit closing qualifier. A prefix
// construction without a matching name remains opaque up to punctuation,
// even when its very first character is a sequencing word.
function playerOperandEnd(text, players) {
  const command = text.replace(COMMAND_PREFIX, '');
  const direct = ATTACK_INTENT.exec(command);
  const fronted = /^[把将]/u.test(command);

  if (!direct && !fronted) return 0;

  const object = command.slice(direct ? direct[0].length : 1)
    .trimStart()
    .replace(OBJECT_PREFIX, '');

  const named = NAMED_PLAYER.exec(object);
  if (named) return text.length - object.length + named[0].length;

  const prefix = PLAYER_PREFIX.exec(object);
  if (!prefix) return 0;

  const tail = object.slice(prefix[0].length);
  const start = text.length - tail.length;
  const comma = tail.search(INDEPENDENT_SEPARATOR);
  const fallback = comma < 0 ? text.length : start + comma;

  // Protect the longest spelling, including dead names, so a shorter
  // living prefix cannot steal a more specific operand. Actual selection
  // still requires playerByName's exact, living, valid-ID match.
  let longest = '';

  if (Array.isArray(players)) {
    for (const player of players) {
      const name = boundedString(player?.name);

      if (name.length > longest.length && tail.startsWith(name)) {
        longest = name;
      }
    }
  }

  if (!longest) return fallback;

  const end = start + longest.length;
  let suffix = tail.slice(longest.length).trimStart();

  if (fronted) {
    const verb = ATTACK_INTENT.exec(suffix);
    if (!verb) return fallback;

    suffix = suffix.slice(verb[0].length)
      .replace(/^(?:一下|一顿|了)?[吧啊呀]?\s*/u, '');
  }

  if (!suffix || INDEPENDENT_SEPARATOR.test(suffix[0])) return end;

  return playerByName(players, longest) && startsNextCommand(suffix)
    ? end
    : fallback;
}

function* sentenceClauses(sentence, players) {
  let rest = sentence.trim();
  let independent = true;

  while (rest) {
    rest = rest.replace(/^先\s*/u, '');

    const correction = independent && CORRECTION_PREFIX.test(rest);
    if (correction) rest = rest.replace(CORRECTION_PREFIX, '');

    const protectedEnd = playerOperandEnd(rest, players);
    const separator = COMMAND_SEPARATOR.exec(rest.slice(protectedEnd));
    const end = separator ? protectedEnd + separator.index : rest.length;
    const clause = rest.slice(0, end).trim();

    if (clause) {
      yield { clause, independent, correction };
      independent = false;
    }

    if (!separator) return;

    if (INDEPENDENT_SEPARATOR.test(separator[0])) independent = true;
    rest = rest.slice(end + separator[0].length).trimStart();
  }
}

function* commandClauses(input, players) {
  for (const sentence of input.split(SENTENCE_BOUNDARY)) {
    let negated = false;
    let suppressed = false;

    for (const { clause, independent, correction } of sentenceClauses(
      sentence,
      players
    )) {
      // A comma permits an independent noncombat command, but does not
      // lift the sentence's combat prohibition.
      if (independent) suppressed = false;
      if (correction) negated = false;
      if (suppressed) continue;

      if (ATTACK_NEGATION.test(clause)) {
        const object = attackObject(clause);

        if (explicitPlayerName(object) === null && !playerByName(players, object)) {
          negated = true;
          suppressed = true;

          // These are affirmative controls expressed as prohibitions.
          // Keep the combat prohibition in effect for subsequent clauses.
          if (parseSkipCommand(taskCommand(clause)) ||
              /^(?:原地\s*)?(?:待命\s*)?别动[吧呀啊]?$/u.test(
                clause.replace(COMMAND_PREFIX, '')
              )) {
            yield clause;
          }

          // Suppress the entire prohibited group, including subordinate
          // temporal phrases containing 撤回, 家 or other action vocabulary.
          continue;
        }
      }

      if (
        negated &&
        (COMBAT_VERB.test(clause) || SHORT_ATTACK_TARGET.test(clause))
      ) {
        continue;
      }

      yield clause;
    }
  }
}

function shorthandAttackObject(text, players) {
  if (SHORT_ATTACK_TARGET.test(text)) return text;

  // Preserve 小明去打怪 for a known nearby addressee without accepting
  // arbitrary prose before a combat verb or inferring a player attack.
  const addressed = /^([\p{L}\p{N}_]{1,32}?)\s*(去.+)$/u.exec(text);
  if (!addressed) return '';

  const player = closestMention(players, entry =>
    boundedString(entry.name) === addressed[1]
  );
  if (!player) return '';

  const object = attackObject(addressed[2]);
  return SHORT_ATTACK_TARGET.test(object) ? object : '';
}

function parseClause(text, nearby) {
  const object = attackObject(text);
  const explicitName = explicitPlayerName(object);

  // Resolve qualified operands before every generic target or action.
  // An unresolved name must never become a nearest-player request.
  if (explicitName !== null) {
    const player = playerByName(nearby.players, explicitName);
    const targetId = cleanTargetId(player?.id);

    return targetId
      ? { action: 'attack', targetKind: 'player', targetId }
      : null;
  }

  // Resolve an exact collection command before interpreting 砍 as combat.
  // Qualified player operands above always retain their V1 semantics.
  const queueAction = parseQueueCommand(text);
  if (queueAction) return queueAction;

  if (/撤回|撤销|拆掉刚才/u.test(text)) {
    return { action: 'undo_build' };
  }

  if (/保护我|守卫|护卫|挡着/u.test(text)) {
    return { action: 'guard' };
  }

  const targetText = object || shorthandAttackObject(text, nearby.players);
  const species = FEIYU_SPECIES.find(key =>
    targetText.includes(ANIMAL_RULES[key].name)
  );

  if (species || /动物/u.test(targetText)) {
    const animal = closestMention(
      nearby.animals,
      entry => !species || entry.species === species
    );

    return attackAction('animal', animal, species);
  }

  // Preserve the existing short-form mob commands, such as 骷髅 and 弓手.
  if (/怪|僵尸|巡逻|弓手|骷髅|铁甲/u.test(targetText)) {
    return attackAction('mob', closestMention(nearby.mobs));
  }

  // Generic mob and animal vocabulary must win over bare player names.
  if (object) {
    if (/^(?:队友|玩家|人)$/u.test(object)) {
      return attackAction('player');
    }

    const player = playerByName(nearby.players, object);
    if (player) return attackAction('player', player);
  }

  const templateText = text.replace(/玩家/gu, '');
  const template = TEMPLATE_PATTERNS.find(([pattern]) =>
    pattern.test(templateText)
  )?.[1];

  if (template) {
    return {
      action: 'build',
      template,
      material: detectMaterial(text, template),
      size: detectSize(text),
      anchor: /你前面|肥鱼前面|原地/u.test(text)
        ? 'feiyu_front'
        : 'player_front'
    };
  }

  if (/停下|别动|原地|待命|等我/u.test(text)) {
    return { action: 'stay' };
  }

  if (/跟我走|跟着我|过来|集合/u.test(text)) {
    return { action: 'follow' };
  }

  return null;
}

function actionDescription(action) {
  switch (action.action) {
    case 'follow':
      return '跟紧你';
    case 'stay':
      return '原地待命';
    case 'guard':
      return '保护你';
    case 'undo_build':
      return '撤回上次的建筑';
    case 'gather':
      return `采集${action.count}个${HARVEST_RESOURCE_NAMES[action.resource]}`;
    case 'pause':
      return '暂停任务';
    case 'resume':
      return '继续任务';
    case 'skip':
      return action.resource
        ? `跳过${HARVEST_RESOURCE_NAMES[action.resource]}采集`
        : '跳过当前任务';
    case 'status':
      return '查看采集进度';
    case 'build':
      return `用${FEIYU_MATERIAL_NAMES[action.material]}造${FEIYU_TEMPLATE_NAMES[action.template]}`;
    case 'attack':
      if (action.species) return `去找${ANIMAL_RULES[action.species].name}`;
      if (action.targetKind === 'player') return '找玩家切磋';
      if (action.targetKind === 'animal') return '去找动物';
      return '去打怪物';
    default:
      return '出发';
  }
}

export function parseFeiyuLocal(text, context = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    return localResult('咕噜咕噜～大肥鱼在呢！想让我做什么呀？');
  }

  if (text.length > 4096 || chatLength(text) > MAX_INPUT_LENGTH) {
    return localResult('哎呀，字太多啦！肥鱼的泡泡装不下，分几句告诉我吧～');
  }

  const input = text.normalize('NFC').trim();
  const unwrapped = input.replace(METATEXT_WRAPPERS, '');

  // Inspect the original message and its unwrapped header before exposing
  // any quoted or logged payload to sentence or command tokenization.
  if (METATEXT_HEADER.test(input) || METATEXT_PREFIX.test(unwrapped)) {
    return localResult('咕噜～肥鱼看懂啦，这是文字记录，不是要我执行的命令哦！');
  }

  const nearby = context?.nearby ?? {};
  const clauses = [...commandClauses(input, nearby.players)];

  // Reject the whole collection request, even if the rare material occurs
  // after the fifth step. In 我要用萤石造个爱心, 要 introduces a build,
  // not acquisition. Mask only the construction-material phrase so other
  // rare-resource acquisition requests are still detected.
  if (clauses.some(clause => {
    const command = taskCommand(clause).replace(GLOWSTONE_BUILD_MATERIAL, '');
    return RARE_HARVEST.test(command) &&
      (GATHER_VERB.test(command) ||
        /^(?:钻石|紫水晶|幸运方块|雷击木|萤石)$/u.test(command));
  })) {
    return localResult('咕噜～稀有矿物和特殊方块要留给你亲自发现哦！肥鱼可以帮你采原木、石头、泥土、沙子、煤炭和铁矿～');
  }

  if (UNSUPPORTED_REQUEST.test(input)) {
    return localResult('咕噜？！这可超出肥鱼的本事啦！我会盖房、搭桥、打怪，可不会把世界折腾坏哦～');
  }

  const plan = [];
  const seen = new Set();

  for (const clause of clauses) {
    if (plan.length >= FEIYU_MAX_PLAN_STEPS) break;

    const action = parseClause(clause, nearby);

    if (!action || seen.has(action.action)) continue;

    if (!REPEATABLE_ACTIONS.has(action.action)) seen.add(action.action);
    plan.push(action);
  }

  if (plan.length > 0) {
    const description = plan.map(actionDescription).join('，再');
    return localResult(`收到！大肥鱼这就${description}，咕噜～`, plan);
  }

  if (/你是谁|你叫什么/u.test(input)) {
    return localResult('我是大肥鱼呀！会盖房、会打怪，还会一本正经地吐泡泡～');
  }

  if (/你好|您好|哈喽|嗨|早上好|晚上好|hello|hi\b/iu.test(input)) {
    return localResult('你好呀！大肥鱼甩着尾巴来报到啦～');
  }

  if (/哈哈|嘿嘿|嘻嘻|笑死/u.test(input)) {
    return localResult('嘿嘿嘿，别笑啦，再笑我就要吐一串泡泡了！');
  }

  if (/谢谢|辛苦了/u.test(input)) {
    return localResult('不客气！给肥鱼一个夸夸就满血复活啦～');
  }

  return localResult('咕噜？这个我还没学会。试试让我盖小屋、搭座桥，或者跟着你走吧！');
}
