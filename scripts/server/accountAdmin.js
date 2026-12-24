import path from 'node:path';
import { auditRooms, openAccounts } from './legacy.js';
const dir = process.env.MC_SAVE_DIR || path.resolve('saves');
const [op, value, param] = process.argv.slice(2);
const print = data => console.log(JSON.stringify(data, null, 2));
if (op === 'inventory') {
  print(auditRooms(dir));
} else {
  const accounts = openAccounts(dir);
  try {
    switch (op) {
      case 'new': print(accounts.issue({ room: value })); break;
      case 'claim':
        if (!value || !param) throw Error('必须指定房间和旧档键');
        print(accounts.issue({ room: value, owner: param })); break;
      case 'list': print(accounts.db.prepare(`SELECT a.id,a.username,a.disabled,b.room,b.owner,b.nickname,b.legacy
        FROM accounts a JOIN bindings b ON a.id=b.account`).all()); break;
      case 'status': print(accounts.db.prepare(`SELECT id,kind,room,owner,target,expires,
        CASE WHEN state='open' AND expires<=? THEN 'expired' ELSE state END AS state FROM codes`).all(Date.now())); break;
      case 'revoke': accounts.revoke(Number(value)); break;
      case 'reissue': print(accounts.issue({replace: Number(value)})); break;
      case 'reset': print(accounts.issue({reset: Number(value)})); break;
      case 'disable':
        if (param !== '--keep-save') throw Error('核实误注册后请附 --keep-save 保留存档');
        accounts.disable(Number(value)); break;
      default: throw Error('inventory | new [room] | claim room owner | list | status | revoke/reissue codeId | reset accountId | disable accountId --keep-save');
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  finally { accounts.db.close(); }
}
