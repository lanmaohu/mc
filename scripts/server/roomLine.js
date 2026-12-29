import { lineCells, lineItem, checkLine } from '../buildLine.js';
import { lineReason, visibleCell } from '../lineValidation.js';
import { terrainBlocks } from '../voxelTerrain.js';
import { blockEditKey } from '../multiplayer/blockEdits.js';
import { appendSalvageLedger } from '../salvageLedger.js';

const same=(a,b)=>a && b && a.x===b.x && a.y===b.y && a.z===b.z;
export function lineAction(ctx,p,m) {
  const {room,read,canEdit,activeOwner,ownsProfileWrite,readProfileForSave,saveRoom,publish}=ctx;
  const {id,key,start,anchor,axis,sign,length,saveSequence,arenaRound}=m;
  const owner=activeOwner(p), session=p.saveSession;
  const fail=error=>({error,id});
  if (!p.p4 || !owner || !session || !lineItem(key) || !/^[\w-]{1,64}$/.test(id) || typeof id!=='string') return fail('无法建造');
  const old=session.lineReceipt;
  if (old?.id===id) return {id,ledger:room.profiles.get(owner)?.salvageLedger,ok:true};
  if (m.type==='line_query') return fail('未提交，请重新预览');
  const editable=c=>canEdit(p,c,arenaRound);
  if (p.arenaInside) return fail('竞技场内无法连续建造');
  if (!p.isActive || p.isDead || p.heldItemKey!==key || p.snowRide || !lineCells(start,'x',1,1).length ||
      arenaRound!==(room.arena?.round??0)) return fail('物品或回合已变化');
  if (m.type==='line_begin') {
    p.line=null;
    if (!lineCells(anchor,'x',1,1).length || Math.hypot(start.x-anchor.x,start.y-anchor.y,start.z-anchor.z)!==1 ||
        Math.hypot(p.x-anchor.x,p.y-anchor.y,p.z-anchor.z)>3.87 || !read(anchor.x,anchor.y,anchor.z) ||
        !visibleCell(p,anchor,read) || !editable(start) || read(start.x,start.y,start.z)!==0) return fail('起点不可达');
    p.line={id,key,start,anchor,session,arenaRound};
    return {id,begun:true};
  }
  const begin=p.line;
  if (!begin || begin.id!==id || !same(begin.start,start) || key!==begin.key || begin.session!==session ||
      arenaRound!==begin.arenaRound || !read(begin.anchor.x,begin.anchor.y,begin.anchor.z) ||
      !ownsProfileWrite(p,owner,m) || !Number.isSafeInteger(saveSequence) ||
      saveSequence<=session.savedSequence) return fail('预览已失效');
  p.line=null;
  const profile=readProfileForSave(owner,m,p.name);
  if (profile.hotbar?.[p.slot-1]!==key) return fail('请重新选择方块');
  const cells=lineCells(start,axis,sign,length);
  const people=[...room.players.values()].filter(v=>v.joined&&!v.isDead);
  const result=checkLine(cells,profile.inventory[key],c=>lineReason(c,p,read,editable,people));
  if (!result.ok) return fail(result.errors.find(s=>s && !s.includes('stock'))||'库存不足或长度无效');
  const ledger=appendSalvageLedger(profile.salvageLedger,{[key]:-length});
  if (!ledger) return fail('库存异常');
  const edits=cells.map(c=>({...c,blockId:terrainBlocks[key].id}));
  const before=room.profiles.get(owner), sequence=session.savedSequence;
  const prior=edits.map(c=>room.blockChanges.get(blockEditKey(c)));
  for(const edit of edits) room.blockChanges.set(blockEditKey(edit),edit);
  profile.inventory[key]-=length;
  profile.salvageLedger=ledger;
  room.profiles.set(owner,profile);
  session.savedSequence=saveSequence;
  session.lineReceipt={id,sequence:saveSequence};
  if (saveRoom()===null) {
    edits.forEach((c,i)=>prior[i]?room.blockChanges.set(blockEditKey(c),prior[i]):room.blockChanges.delete(blockEditKey(c)));
    if (before) room.profiles.set(owner,before);else room.profiles.delete(owner);
    session.savedSequence=sequence;
    session.lineReceipt=old;
    return fail('保存失败，未扣材料');
  }
  for(const edit of edits) publish(edit);
  return {id,ok:true,ledger};
}
