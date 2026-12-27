import { book, chapters, letters, readLetters } from './rules.js';

const icons = ['✦','◆','❖','✿','☄','◒','◈','✧'];
export function pages(panel,button,original) {
  const page=panel.wildPage??0, finds=panel.state?.finds??{};
  const keys=Object.keys(book);
  const count=list=>list.filter(k=>finds[k]).length;
  const tabs=['寻景手记',...chapters].map((v,i)=>{
    const items=keys.slice((i-1)*8,i*8);
    return button('wild-'+i,v+(i?' '+count(items)+'/8':''),page===i?'q-on':'');
  }).join('');
  const bar='<div class="wild-index">'+tabs+'</div>';
  if (!page) return bar+original;
  const cards=keys.slice((page-1)*8,page*8).map((id,i)=>{
    const [name,rare,clue,prize]=book[id];
    const seen=Object.hasOwn(finds,id);
    const nearby=panel.wild?.visible.has(id);
    const reward=id==='wings' && finds[id]==='金蝶书签'?'金蝶书签':seen && id==='bow' && finds[id]==='七彩宝匣'?'七彩宝匣':prize;
    const notes=id==='bottle' && readLetters(finds);
    const hint=notes?.length ? '瓶中信 '+notes.length+'/'+letters.length+' · '+notes.join(' ') : clue;
    return '<article class="wild-card r'+rare+(seen?' acquired':'')+'"><header><i>'+icons[i]+'</i><strong>'+name+
      '</strong><small>'+'★'.repeat(rare)+'</small></header><p>'+hint+'</p><b>'+
      (seen?'✓ '+reward:nearby?'附近有迹象':'未发现')+'</b></article>';
  });
  const pet=panel.state?.companion;
  let tray='';
  if(page===3 && pet){
    const age=Math.max(0,Math.floor((Date.now()-pet.since)/1000));
    const btn=(op,label)=>button('dragon-'+op,label,'q-primary',!!panel.pending);
    const status=pet.saveFailed ? '孵化保存失败，蛋已保留。'+btn('retry','重试保存')+btn('take','收回蛋') :
      pet.state==='carry' ? '带回家，面向平地。'+btn('set','在前方放蛋') :
      pet.state==='nest'?'正在孵化 · 还需 '+Math.max(0,30-age)+' 秒'+btn('take','收回蛋'):
      pet.state==='young'?'幼龙跟随 · 约 '+Math.max(0,90-age)+' 秒后可骑乘':
      pet.ride?'骑乘中 · 跑得更快，跳得更高'+btn('walk','下龙'):
      '龙已长大，随时可以出发。'+btn('ride','骑乘');
    tray='<section class="q-actions"><h3>我的龙</h3>'+status+'</section>';
  }
  return bar+tray+'<div class="wild-summary">奇遇收藏　'+count(keys)+' / '+keys.length+
    '　·　靠近收录，瓶中信可收齐三封。星星越多越罕见。</div><div class="nature-grid">'+cards.join('')+'</div>';
}
