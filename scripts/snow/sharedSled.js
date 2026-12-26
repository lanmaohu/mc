const ui = name => document.getElementById('snow-' + name);

export class SharedSled {
  constructor(park, mp) {
    this.park = park;
    this.mp = mp;
    this.seq = 0;
    ui('swap').onclick = ()=>this.replay('swap');
    ui('cancel').onclick = ()=>this.replay('cancel');
    ui('boost').onclick = ()=>this.boost();
    ui('front').onclick = () => this.board();
  }

  refresh() {
    const online = this.mp.connected && this.mp.selfId;
    const offers = online ? [...this.mp.remotePlayersMap.values()].filter(p => p.sledOffer && p.isLocatable) : [];
    const key = JSON.stringify([online, ...offers.map(p => [p.sledOffer, p.displayName ?? p.name])]);
    if (this.menuKey === key) return;
    this.menuKey = key;
    ui('front').disabled = !online;
    const seats = ui('seats');
    seats.replaceChildren();
    if (!online || !offers.length) {
      seats.textContent = online ? '队友坐上前座后，点这里出现的名字就能坐后座。' : '两位玩家联机进入同一房间的雪场，就能一起滑。';
      return;
    }
    for (const driver of offers) {
      const id = driver.sledOffer;
      const btn = document.createElement('button');
      if (!seats.childElementCount) {
        const key = document.createElement('kbd');
        key.textContent = '0';
        btn.append(key);
      }
      btn.append('坐后座 · ' + (driver.displayName ?? driver.name));
      btn.onclick = () => this.board(id);
      seats.append(btn);
    }
  }

  board(id) {
    const park = this.park;
    if (this.pending || !park.inside || !park.menu.open) return;
    park.close();
    park.exit();
    if (!this.mp.sendSledAction(id ? 'join' : 'open', id)) return this.unavailable();
    this.pending = setTimeout(() => this.unavailable(), 5000);
  }

  unavailable() {
    clearTimeout(this.pending);
    this.pending = null;
    this.park.player.hud?.showToast('暂时无法上车，请重新打开雪场菜单', 2300);
  }

  receive(msg) {
    const park = this.park;
    if (msg.type === 'sled_unavailable') return this.unavailable();
    if (msg.type === 'sled_end') {
      if (this.frame?.id === msg.id) this.disconnect();
      return;
    }
    if (!this.frame) {
      if (!this.pending) return;
      clearTimeout(this.pending);
      this.pending = null;
      const p = park.player;
      if (park.ride || !park.inside || !p.isActive || p.bedRest || p.interactionModalOpen) {
        this.mp.sendSledAction('leave', msg.id,{round:msg.round});
        return;
      }
      park.start('sled', msg.front === this.mp.selfId ? 'front' : 'rear');
    }
    if (this.frame && msg.id !== this.frame.id) return;
    const run = park.ride;
    if (!run) return;
    if (msg.round<this.frame?.round || msg.team?.ballot<this.frame?.team?.ballot && msg.round===this.frame?.round) return;
    const driver = msg.front===this.mp.selfId;
    run.seat = driver?'front':'rear';
    const replay = this.frame?.run.finished && !msg.run.finished;
    const changed = !this.frame || this.frame.rear !== msg.rear || replay;
    this.frame = msg;
    this.partnerId = driver ? msg.rear : msg.front;
    park.ready = msg.ready;
    if (changed) {
      if (replay) {
        park.touch.cancelInput();
        park.player.snowJumpPressed = park.player.holdingJump = false;
        park.player.clearHeldInputs();
        park.player.input.set(0,0,0);
        park.records.start(run);
      }
      Object.assign(run, msg.run);
      park.place();
      park.viewYaw = park.lastFlash = 0;
      const other = this.mp.remotePlayersMap.get(this.partnerId);
      const name = other?.displayName ?? other?.name ?? '队友';
      ui('route').textContent = driver ? '双人爬犁 · 前座' : '双人爬犁 · 后座';
      ui('leave').innerHTML = msg.rear ? '<kbd>E</kbd> 下车' : '<kbd>E</kbd> 取消';
      ui('hint').textContent = !msg.rear ? '请队友在雪场打开「选项目」，点击「坐后座」' :
        driver ? '后座 · ' + name + (park.touch.enabled ? '　摇杆转向 · 按住漂移' : '　A / D 转向 · W / S 加减速 · 空格漂移')
          : '前座 · ' + name + (msg.team?' 驾驶 · 压橙带时助推':' 正在驾驶，一起看雪景吧');
      document.body.classList.toggle('snow-coasting', !driver || !msg.rear);
    }
    if (msg.result) park.records.tandem(run,msg.result);
    if (msg.run.finished && msg.team) {
      const {poll,decision} = msg.team;
      const label = value=>value==='same'?'原座':value==='swap'?'换座':'待选';
      ui('again').innerHTML = '<kbd>R</kbd> 原座再来';
      ui('swap').hidden = false;
      ui('cancel').hidden = !poll;
      ui('vote').hidden = false;
      ui('vote').textContent = poll ? (decision==='conflict'?'选择不同，请改选 · ':'等待同意 · ')+
        '前座 '+label(poll.front)+' / 后座 '+label(poll.rear)+' · 剩 '+poll.seconds+' 秒':
        decision==='cancel'?'选择已取消或超时，成绩保留':'两人选择相同方案后发车';
    } else if (msg.run.finished) {
      ui('again').innerHTML = msg.replay === this.mp.selfId ? '等待队友确认' :
        msg.replay ? '<kbd>R</kbd> 同意再来' : '<kbd>R</kbd> 一起再来';
    }
  }

  get countdown() {
    if (!this.frame?.rear) return '等待队友坐后座';
    return Math.ceil(this.frame.ready) + ' 秒后一起出发';
  }

  input() {
    if (!this.frame) return;
    const p = this.park.player;
    const loaded = !!p.world.getBlock(Math.round(p.position.x), 0, Math.round(p.position.z));
    const data = { id: this.frame.id, round:this.frame.round, loaded };
    if (this.frame.front === this.mp.selfId && !p.interactionModalOpen) {
      data.turn = p.input.x / p.maxSpeed;
      data.push = p.input.z / p.maxSpeed;
      data.jump = p.holdingJump || p.snowJumpPressed;
    }
    p.snowJumpPressed = false;
    return data;
  }

  step(r, dt) {
    const state = this.frame.run;
    const alpha = state.finished ? 1 : 1 - Math.exp(-26 * dt);
    for (const key of ['x','y','z','yaw','pitch','lean','speed','progress']) {
      r[key] += (state[key] - r[key]) * alpha;
    }
    for (const key of ['time','bestSpeed','count','drift','flash','event','finished']) r[key] = state[key];
  }

  alignPartner() {
    if (!this.partnerId) return;
    const r = this.park.ride;
    this.mp.remotePlayersMap.get(this.partnerId)?.sitWithLocalPlayer(r, r.seat === 'front' ? 'rear' : 'front');
  }

  renderBoost(r) {
    const {team} = this.frame ?? {};
    const show = r?.seat==='rear' && team?.prompt!=null && !r.finished;
    ui('boost').hidden = !show;
    if (show && ui('boost').dataset.pad!==String(team.prompt)) {
      ui('boost').dataset.pad = team.prompt;
      ui('boost').innerHTML = '<kbd>空格</kbd> 助推 · '+team.boosts+'/3';
    }
  }

  boost() {
    const f = this.frame;
    if (f?.team?.prompt==null || f.rear!==this.mp.selfId || this.park.player.interactionModalOpen) return;
    this.mp.sendSledAction('boost',f.id,{round:f.round,seq:++this.seq,pad:f.team.prompt});
  }

  replay(choice='same') {
    const f = this.frame;
    if (!f?.run.finished || (!f.team && (choice!=='same' || f.replay===this.mp.selfId))) return;
    this.mp.sendSledAction('again',f.id,{round:f.round,choice,ballot:f.team?.ballot});
  }

  leave() {
    if (this.frame) this.mp.sendSledAction('leave', this.frame.id,{round:this.frame.round});
    this.frame = this.partnerId = null;
  }

  disconnect() {
    clearTimeout(this.pending);
    this.pending = null;
    if (!this.frame) return;
    this.frame = this.partnerId = null;
    for (const name of ['boost','swap','cancel','vote']) ui(name).hidden = true;
    if (this.park.ride?.finished) {
      // Let the other rider read their result and choose their own way home.
      ui('again').innerHTML = '<kbd>R</kbd> 单人重玩';
      return;
    }
    this.park.exit();
    this.park.player.hud?.showToast('双人同乘已结束，可重新选项目', 2300);
  }
}
