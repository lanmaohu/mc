import * as THREE from 'three';
import { VoxelMob } from './mobs/voxelMob.js';
import { MOB_TYPES } from './mobs/mobRegistry.js';
import { QuestWorld, southGate } from './questWorld.js';
import { reportView, targetGuide } from './rallyView.js';
import { maxCraftCount } from './craftingRules.js';
import { directAttackDamage } from './potions.js';
import { combatTarget, translate } from './bowFlight.js';
import { sweepImpact } from './rangedCombatRules.js';
import { isSolidBlockId } from './voxelTerrain.js';
import { labels, tabs, journey, JourneyModels } from './journeyView.js';
import { followTarget, selectTarget } from './returnTarget.js';
import './quests.css';

const errors = { no_site:'大石城堡还没有生成，请稍后查看。', not_ready:'等待角色同步，请稍后重试。',
  stale:'活动已更新，请重新选择。', save_failed:'本局结果待保存，请重试。' };
const roles = { melee:'近战', ranged:'远程', supply:'补给' };
const time = s => String(Math.floor(s / 60)).padStart(2,'0') + ':' + String(s % 60).padStart(2,'0');
const escapeText = v => String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const button = (name, text, cls = '', disabled = false) =>
  '<button type="button" data-q="' + name + '" class="' + cls + '"' + (disabled ? ' disabled' : '') + '>' + text + '</button>';
const map = '<div class="q-map" aria-label="大石城堡示意图"><i></i><i></i><i></i><i></i>' +
  '<b>北厅</b><b>中央王殿</b><strong>⚑ 守护旗</strong><em>↑ 南门</em></div>';

function banner() {
  const group = new THREE.Group();
  for (const [x,y,w,h,color] of [[0,1.45,0.12,2.9,0xe4cf99],[0.76,2.34,1.45,0.88,0xffb421],
      [0.72,2.34,0.38,0.38,0xfff4b9],[0,0.13,0.68,0.26,0x466180]]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,w === 0.68 ? w : 0.12), new THREE.MeshBasicMaterial({color}));
    mesh.position.set(x,y,0);
    group.add(mesh);
  }
  return group;
}

export class QuestPanel {
  models = new Map();
  flag = banner();
  target = '';
  timer = 0;
  constructor({ scene, world, player, mpClient, dayNight, forgeUI, hud }) {
    Object.assign(this, {scene,world,player,mpClient,dayNight,forgeUI,hud});
    this.journey = new JourneyModels(scene);
    this.flag.visible = false;
    scene.add(this.flag);
    this.dialog = document.createElement('dialog');
    this.dialog.id = 'quests';
    this.dialog.setAttribute('aria-label','任务');
    this.dialog.innerHTML = '<header><b>⚑ 任务</b><span role="status"></span>' + button('close','关闭') + '</header><main></main>';
    document.body.append(this.dialog);
    this.body = this.dialog.querySelector('main');
    this.status = this.dialog.querySelector('header span');
    this.strip = document.createElement('span');
    this.strip.id = 'quest-strip';
    this.strip.hidden = true;
    document.getElementById('compass-bar').append(this.strip);
    const entry = document.getElementById('btn-quests');
    // Enter/Space on the pause screen must not also request pointer lock.
    entry.addEventListener('keydown', e => e.stopPropagation());
    entry.onclick = () => this.open();
    document.getElementById('notice-quests').onclick = () => {
      this.mpClient.noticeBoard.close();
      this.open();
    };
    this.dialog.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    for (const type of ['keydown','keyup','mousedown','pointerdown','touchstart','touchend']) {
      this.dialog.addEventListener(type, event => event.stopPropagation());
    }
    this.dialog.addEventListener('click', e => {
      e.stopPropagation();
      const action = e.target.closest('button')?.dataset.q;
      if (action) this.action(action);
    });
    dayNight.onQuestSkip = reason => { this.skip = reason; };
    this.reset();
  }

  reset() {
    this.local = this.state = this.pending = null;
    this.skip = this.target = this.feedback = '';
    this.page = 'siege';
    this.selected = this.preview = null;
    this.strip.hidden = true;
    this.draw(null);
    this.close();
  }

  onDeath() {
    if (this.local && this.key) this.local.died(this.key,this.player.position);
  }

  points() {
    const gate = southGate(this.mpClient.questSite);
    return {gate:gate && {...gate,id:[gate.x,gate.y,gate.z].join('/')},
      bed:this.state?.bed,death:this.player.isDead ? null : this.state?.death};
  }

  mark(kind) {
    this.selected = selectTarget(kind,this.points());
    this.target = this.selected?.kind ?? '';
    this.feedback = this.target ? '已标记'+labels[kind] : '已清除导航';
  }

  open() {
    if (this.player.isDead || this.player.interactionModalOpen || this.dialog.open) return;
    this.page = 'siege';
    this.feedback = '';
    this.returnFocus = document.activeElement;
    this.body.scrollTop = 0;
    this.player.setInteractionModalOpen(true);
    this.dialog.showModal();
    this.render();
    this.dialog.querySelector('button').focus();
  }

  close() {
    if (!this.dialog.open) return;
    this.preview = null;
    this.dialog.close();
    this.player.setInteractionModalOpen(false);
    this.returnFocus?.focus?.({preventScroll:true});
  }

  receive(msg) {
    if (msg.type === 'quest_state') {
      const old = this.state;
      if (old && old.revision > msg.state.revision) return;
      this.state = msg.state;
      if (old?.joined && !this.state.joined && this.target === 'gate') this.target = '';
      if (old && this.state.report?.id && old.report?.id !== this.state.report.id) {
        this.hud.showToast(reportView(this.state.report).title + ' · 菜单 → 任务查看战报', 4000);
      } else if (old && !old.failed && this.state.failed) this.hud.showToast(errors.save_failed, 4000);
      else if (this.state.message && old?.message !== this.state.message) this.hud.showToast(this.state.message,4000);
      if (old && this.state.trip && old.trip?.id!==this.state.trip.id)
        this.hud.showToast(this.state.trip.reason+' · 菜单 → 任务 → 护送',4000);
      this.draw(this.state.event);
    } else if (this.pending?.request === msg.request) {
      const action = this.pending.action;
      this.pending = null;
      this.feedback = msg.error ? (errors[msg.error] || msg.error) : '';
      if (!msg.error && action === 'join') this.mark('gate');
      if (!msg.error && action === 'place') this.preview = null;
      if (!msg.error && action === 'recall') this.feedback = '已收回收藏';
      if (!msg.error && action === 'leave' && this.target === 'gate') this.target = '';
    }
    this.render();
  }

  action(action) {
    if (action === 'close') return this.close();
    if (action === 'craft') { this.close(); this.forgeUI.previewArrows(); return; }
    if (action.startsWith('page-')) {
      this.page = action.slice(5);
      this.feedback = '';
      this.preview = null;
      this.body.scrollTop = 0;
      this.render();
      this.body.querySelector('[data-q="'+action+'"]')?.focus({preventScroll:true});
      return;
    }
    if (action.startsWith('escort')) return this.submit(action,{trip:this.state?.escort?.id || ''});
    if (action.startsWith('recall-')) return this.submit('recall',{item:action.slice(7)});
    if (action==='place' && this.preview) return this.submit('place',this.preview);
    if (action==='cancel') { this.preview = null; this.feedback = ''; return this.render(); }
    if (action.startsWith('preview-')) {
      const p = this.player.position;
      const dir = this.player.camera.getWorldDirection(new THREE.Vector3());
      dir.y = 0;
      dir.normalize();
      const x = Math.round(p.x+dir.x*2), z = Math.round(p.z+dir.z*2);
      const level = Math.round(p.y-this.player.height+0.5);
      const y = [level,level-1,level+1].find(v=>this.world.getTerrainBlockId(x,v-1,z) &&
        !this.world.getTerrainBlockId(x,v,z)) ?? level;
      this.preview = {item:action.slice(8),point:{x,y,z}};
      this.feedback = '';
      this.render();
      this.body.querySelector('[data-q="place"]')?.focus();
      return;
    }
    if (Object.hasOwn(labels,action) || action==='clear') {
      this.mark(action);
      return this.render();
    }
    const role = Object.hasOwn(roles, action) ? action : '';
    this.submit(role ? 'role' : action, {role});
  }

  submit(action, payload = {}) {
    if (!this.state || this.pending) return;
    const request = crypto.randomUUID?.() ?? String(Date.now()) + '-' + Math.random();
    const msg = {action, request, round:this.state.round, ...payload};
    this.pending = {action, request, at:performance.now()};
    this.feedback = '';
    if (this.local) {
      const error = this.local.command(this.key, msg);
      this.receive({type:'quest_state', state:this.local.snapshot(this.key)});
      this.receive({type:'quest_ack', request, error});
    } else if (!this.mpClient.sendQuest(msg)) {
      this.receive({type:'quest_ack', request, error:'not_ready'});
    }
    this.render();
  }

  render() {
    if (!this.dialog.open) return;
    const s = this.state;
    this.status.textContent = this.pending ? '正在同步…' : (this.feedback || s?.message || '');
    if (!s) {
      this.body.textContent = '等待世界同步，连接后自动更新。';
      this.lastContent = '';
      return;
    }
    const {isNight,secondsRemaining} = this.dayNight.getPhaseInfo();
    const gate = southGate(this.mpClient.questSite);
    const guide = targetGuide(this.player.position, 0, gate);
    const arrows = maxCraftCount(this.player.inventory,'arrow');
    const rows = s.roster.map(row => '<span>' + escapeText(row.name) + (roles[row.role] ? ' · ' + roles[row.role] : '') + '</span>').join('');
    const report = s.report && reportView(s.report);
    const nav = '<nav aria-label="任务分类">'+Object.entries(tabs).map(([k,v])=>
      button('page-'+k,v,k===this.page?'q-on':'')).join('')+'</nav>';
    const retry = s.failed ? '<section class="q-actions q-warn">'+errors.save_failed+button('retry','重试保存')+'</section>' : '';
    const body = nav + (this.page!=='siege' ? retry+journey(this,button,escapeText,time) : [
      '<div class="q-grid"><section><h3>大石城堡 · 南门集合</h3>', map, '</section>',
      '<section><div class="q-actions"><b>' + (isNight ? '夜晚' : '距入夜') + ' ' + time(secondsRemaining) + '</b>',
      '<span>' + (s.active ? '正在守城' : s.joined ? '已报名' : '可单人挑战') + '</span></div>',
      '<h2>今晚一起守城</h2><p>天黑前到城里集合。挡住三波怪物，守护旗还剩 1 点耐久就能坚持到天亮。睡觉跳夜会中止挑战。</p>',
      '<div class="q-names">' + (rows || '还没有队友，可单人守城。') + '</div>',
      !gate ? '<p class="q-warn">' + errors.no_site + '</p>' : '',
      s.joined ? '<div class="q-actions">' + Object.entries(roles).map(([k,v]) =>
        button(k, v, s.role === k ? 'q-on' : '')).join('') + button('leave',s.active ? '退出本局' : '取消报名','q-warn') + '</div>'
        : button('join',s.active ? '中途加入' : report || isNight ? '再约一局' : '报名并标记南门','q-primary',!gate || s.failed),
      s.event && !s.event.kind ? '<p>第 ' + s.event.wave + ' 波 · 旗耐久 ' + s.event.hp + '/3</p>' : '',
      '</section></div>',
      '<section class="q-actions"><b>南门集合</b><span>' + (guide ? guide.arrived ? '已到达' : guide.direction + ' · ' + guide.distance + ' 格' : '暂不可用') + '</span>',
      button('gate','重新标记','',!gate), button('clear','清除导航','',!this.target), '</section>',
      '<section class="q-actions"><b>备战</b><span>' + (this.player.inventory.tree || 0) + ' 原木 + ' + (this.player.inventory.stone || 0) +
        ' 石头 · 可制 ' + arrows * 2 + ' 支箭</span>',button('craft','查看配方'),'</section>',
      retry,
      report ? '<section><h3>' + report.title + '</h3><p>' + report.detail + (s.report.won ? ' · 已记录守城胜利' : '') +
        '</p><div class="q-names"><span>击杀 ' + report.kills + '</span><span>助攻 ' + report.assists + '</span><span>守旗 ' + report.guardSec + ' 秒</span></div></section>' : ''
    ].join(''));
    if (this.lastContent === body) return;
    const focus = document.activeElement?.dataset.q;
    const top = this.body.scrollTop;
    this.body.innerHTML = this.lastContent = body;
    this.body.scrollTop = top;
    if (focus && focus !== 'close') (this.body.querySelector('[data-q="' + focus + '"]:not(:disabled)') ||
      this.body.querySelector('button:not(:disabled)'))?.focus({preventScroll:true});
  }

  draw(event) {
    this.journey.draw(this.state?.exhibits,this.state?.escort);
    this.flag.visible = !!event;
    if (event) this.flag.position.copy(event.goal ?? event.flag);
    const active = new Set();
    for (const m of event?.mobs ?? []) {
      active.add(m.id);
      let model = this.models.get(m.id);
      if (!model) {
        const config = {...MOB_TYPES.patrolZombie, name:event.kind ? '伏击者' : '攻城先锋', maxHealth:40};
        model = new VoxelMob(config, new THREE.Vector3(m.x,m.y,m.z), m.id, m.hp);
        this.scene.add(model);
        this.models.set(m.id,model);
      }
      model.restoreHealth(m.hp);
      model.position.set(m.x,m.y,m.z);
      model.rotation.y = Math.atan2(event.flag.x - m.x,event.flag.z - m.z);
    }
    for (const [id,model] of this.models) if (!active.has(id)) {
      this.scene.remove(model);
      model.dispose();
      this.models.delete(id);
    }
  }

  targets() {
    return (this.state?.event?.mobs ?? []).map(m => combatTarget(m.id,m,0.45,1.85));
  }

  melee(stats) {
    if (!this.models.size || this.player.activeSlot !== 9) return false;
    const origin = this.player.camera.position;
    const end = translate(origin,this.player.camera.getWorldDirection(new THREE.Vector3()),stats.reach);
    const hit = sweepImpact(origin,end,this.targets(),(x,y,z) => isSolidBlockId(this.world.getTerrainBlockId(x,y,z)));
    if (hit?.kind !== 'target') return false;
    if (this.local) this.local.hit(this.key,hit.id,directAttackDamage(stats.damage,this.player.potions.active('attackPotion')));
    else this.mpClient.sendBowCommand({type:'combat_melee'},true);
    return true;
  }

  update(dt,yaw,playing) {
    const {player,world,mpClient:mp,dayNight:clock} = this;
    if (this.pending && performance.now() - this.pending.at > 5000) {
      this.pending = null;
      this.feedback = '同步超时，请核对任务状态。';
    }
    if (!mp.connected && !mp.accountGame && mp.canUseOfflineTnt()) {
      const key = player.playerName.trim().toUpperCase().slice(0,16);
      if (this.key !== key) { this.reset(); this.key = key; }
      if (!this.local) {
        this.elapsed = 0;
        this.local = new QuestWorld({ data:world.offlineQuests, clock, now:() => this.elapsed,
          read:world.getTerrainBlockId.bind(world),
          persist:next => {
            const before = world.offlineQuests;
            world.offlineQuests = next;
            if (mp.saveLocalCastleWorld([])) return true;
            world.offlineQuests = before;
            return false;
          }});
      }
      if (playing) this.elapsed += dt * 1000;
      const bedChanged = this.local.context.beds !== world.offlineBeds;
      this.local.updateContext(mp.questSite,new Map([[key,{...player.position, name:player.playerName,alive:!player.isDead}]]),
        {arena:world.arenaSite,castle:mp.castleGuidanceState?.site,beds:world.offlineBeds});
      if (playing || this.skip) this.local.tick(clock,this.skip);
      if (bedChanged || this.state?.revision !== this.local.revision || this.timer<=dt && (this.dialog.open ||
        this.target==='bed' || this.state?.cooldown)) this.receive({type:'quest_state',state:this.local.snapshot(key)});
    }
    this.skip = '';
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.12;
    let text = '';
    if (this.target) {
      const guide = followTarget(this.selected,this.points(),player.position,yaw);
      if (!guide || guide.arrived) {
        if (guide?.arrived) { this.feedback = '已到达'+labels[this.target]; this.hud.showToast(this.feedback,1800); }
        this.target = '';
      } else {
        const arrow = guide.turn || (guide.offset > 0.12 ? '↗' : guide.offset < -0.12 ? '↖' : '↑');
        text = arrow+' '+(this.target==='gate'?'南门':labels[this.target])+' ' + guide.direction + guide.distance + '格';
      }
    }
    const event = this.state?.event;
    if (event?.kind==='escort') {
      const guide = targetGuide(player.position,yaw,event.flag);
      const alert = event.warn ? '清障' : event.wait ? (guide.turn || guide.direction)+guide.distance+'格' : '伏击'+event.wave;
      text = '肥鱼 '+event.hp+'♥ '+event.seconds+'s '+alert;
    } else if (event && player.position.distanceTo(this.flag.position) < 36) {
      text = event.absent ? '10秒内返回' : '⚑ ' + event.hp + '/3 · ' + event.wave + '波 · ' + clock.getPhaseInfo().secondsRemaining + 's';
    }
    this.strip.hidden = !text || !playing;
    this.strip.textContent = text;
    this.render();
  }
}
