import { book, chapters } from './rules.js';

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
    return '<article class="wild-card r'+rare+(seen?' acquired':'')+'"><header><i>'+icons[i]+'</i><strong>'+name+
      '</strong><small>'+'★'.repeat(rare)+'</small></header><p>'+clue+'</p><b>'+
      (seen?'✓ '+reward:nearby?'附近有迹象':'未发现')+'</b></article>';
  });
  return bar+'<div class="wild-summary">奇遇收藏　'+count(keys)+' / '+keys.length+
    '　·　靠近收录，每种收藏一次。星星越多越罕见。</div><div class="nature-grid">'+cards.join('')+'</div>';
}
