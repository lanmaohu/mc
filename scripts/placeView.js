import { placeGuide } from './privatePlaces.js';
import { messages } from './personalClient.js';

export function heightHint(dy) {
  return Math.abs(dy)<=2 ? '' : (dy>0?' ↑':' ↓')+Math.ceil(Math.abs(dy))+'格';
}

export function placesView(panel,button,escape) {
  const places = panel.state.personal?.places ?? [];
  const edit = panel.editPlace;
  const position = panel.player.position;
  let html = '<section class="q-actions"><b>私人地点 '+places.length+'/5</b><span>仅自己可见</span>'+
    button('pin-add','记住这里','q-primary',!!edit)+'</section>';
  if (edit) {
    const remove = edit.op==='delete';
    html += '<section class="q-editor">'+(remove?'<b>删除「'+escape(edit.name)+'」？</b>':
      '<label>地点名称 · 1–12 字<input id="place-name" type="text" autocomplete="off" enterkeyhint="done"></label>')+
      '<div class="q-actions">'+button('pin-cancel','取消','',edit.busy)+
      button('pin-ok',remove?'确认删除':'保存',remove?'q-warn':'q-primary',edit.busy)+'</div>'+
      '<span role="alert">'+escape(edit.error||'')+'</span></section>';
  }
  return html+places.map((place,i)=>{
    const hint = placeGuide(places,place.id,position,0);
    const on = panel.target==='place' && panel.selected?.id===place.id;
    return '<section class="q-actions q-pin'+(on?' active':'')+'"><div><b>'+escape(place.name)+'</b><br><small>'+
      (hint.arrived?'已到达':hint.direction+' '+hint.distance+' 格'+heightHint(place.y-position.y))+'</small></div>'+
      button('pin-track-'+i,on?'当前目标':'设为目标',on?'q-on':'',on||!!edit)+
      button('pin-rename-'+i,'改名','',!!edit)+button('pin-delete-'+i,'删除','q-warn',!!edit)+'</section>';
  }).join('');
}

function done(panel,edit) {
  panel.editPlace = null;
  panel.render();
  (panel.body.querySelector('[data-q="'+edit.source+'"]:enabled') ??
    panel.body.querySelector('[data-q="pin-add"]'))?.focus();
}

export async function placeAction(panel,action) {
  const [,op,index] = action.split('-');
  const places = panel.state?.personal?.places ?? [];
  const point = places[index];
  const edit = panel.editPlace;
  if (edit?.busy) return;
  panel.feedback = '';
  if (op==='track' && point) {
    panel.mark('place',point);
    return panel.render();
  }
  if (op==='cancel' && edit) return done(panel,edit);
  if (op==='ok' && edit) {
    const name = panel.body.querySelector('#place-name')?.value;
    edit.busy = true;
    panel.render();
    const result = await panel.personal.send(edit.op,{id:edit.id,name});
    if (panel.editPlace!==edit) return;
    edit.busy = false;
    if (result.error) {
      edit.error = messages[result.error] || messages.stale;
      panel.render();
      panel.body.querySelector('#place-name')?.focus();
      return;
    }
    panel.feedback = edit.op==='delete'?'已删除地点':'已保存地点';
    return done(panel,edit);
  }
  if (op==='add' && places.length>=5) {
    panel.feedback = messages.place_full;
    return panel.render();
  }
  if (op!=='add' && !point) return;
  panel.editPlace = {op,id:point?.id,name:point?.name,source:action};
  panel.render();
  const input = panel.body.querySelector('#place-name');
  if (input) {
    input.value = point?.name ?? '';
    input.onkeydown = e=>{
      if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); placeAction(panel,'pin-ok'); }
    };
    input.focus();
    input.select();
  } else panel.body.querySelector('[data-q="pin-cancel"]').focus();
  panel.body.querySelector('.q-editor').scrollIntoView({block:'nearest'});
}
