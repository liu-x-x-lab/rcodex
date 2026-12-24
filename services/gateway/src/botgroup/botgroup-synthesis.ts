import type { BotGroupMessage } from "./botgroup-types.js";
import type { PersistedWaveRecord } from "./botgroup-task-ledger.js";

export const synthesisProgress = "正在整理多位专家的执行结果，内容较多，请稍候。";

// 截取中段的路径、提交与风险，单行再长也不挤掉结论。
function segment(text: string, limit: number, seq?: number) {
  if (text.length <= limit) return text;
  const note = seq ? "\n[完整原文见消息 #" + seq + "，可按需回查]" : "\n…（正文超出单条消息上限，已截断）";
  const room = limit - note.length - 6;
  const head = Math.floor(room * .22);
  const tail = Math.floor(room * .34);
  const middle = text.slice(head, -tail);
  const refs = middle.match(/file:\/\/[^\s)]+|(?:\.?\.?\/|[\w.-]{1,120}\/)[^\s)]+|\b[0-9a-f]{7,40}\b/gi) ?? [];
  const risks = middle.match(/(?:风险|未完成|阻塞|失败|P[01])[^\n]{0,140}/g) ?? [];
  const key = room - head - tail;
  const risk = risks.join("\n").slice(0, refs.length ? Math.floor(key / 2) : key);
  return text.slice(0, head) + "…\n" + refs.join("\n").slice(0, key - risk.length)
    + "\n" + risk + "\n…" + text.slice(-tail) + note;
}

export async function prepareSynthesis(taskId: string, wave: PersistedWaveRecord, anchors: number[],
  history: BotGroupMessage[], fetch: (seqs: number[]) => Promise<Map<number, BotGroupMessage>>) {
  const included = Object.values(wave.branchResults);
  const messages = new Map(history.map(m => [m.seq, m]));
  const needed = new Set([...anchors, ...included.flatMap(b => b.resultSeq ? [b.resultSeq] : [])]);
  const missing = [...needed].filter(seq => !messages.has(seq));
  if (missing.length) for (const [seq, m] of await fetch(missing)) messages.set(seq, m);
  const users = anchors.map(seq => messages.get(seq)).filter((m): m is BotGroupMessage => !!m && m.senderType === "user");
  const lines = included.map(b => {
    const m = b.resultSeq ? messages.get(b.resultSeq) : undefined;
    const valid = m && m.meta?.taskId === taskId && m.meta.waveKey === wave.waveKey
      && (m.senderBotId ?? m.meta.botId) === b.botId;
    if (!valid && b.status === "completed") throw new Error("synthesis_branch_missing");
    return { prefix: b.botId+" "+b.status+" #"+(b.resultSeq ?? "-")+" ", text: valid ? m.content : "", seq: b.resultSeq };
  });
  const requests = users.map(m => "#"+m.seq+" "+m.content).join("\n");
  const full = requests + "\n" + lines.map(l => l.prefix+l.text+"\n").join("");
  function render(limit: number) {
    if (full.length <= limit) return full;
    // 原需求与纠正独立分配，重试时同样保证每支均有证据。
    const quota = Math.floor(2400 / Math.max(1, users.length));
    const anchor = requests.length <= 2400 ? requests : users.map(m => "#"+m.seq+" "+segment(m.content, Math.max(80, quota-12), m.seq)).join("\n");
    const each = Math.max(800, Math.floor((limit-anchor.length-1)/Math.max(1,lines.length)));
    return anchor+"\n"+lines.map(l => l.prefix+segment(l.text, each-l.prefix.length-1, l.seq)+"\n").join("");
  }
  return { included, render, size: full.length };
}

// 分支在入库前可能已超过 UTF-8 字节上限，此时也须保留末尾结论。
export function compactBranch(text:string, bytes:number) {
  let low = Math.floor(bytes/3), high = Math.min(text.length, bytes);
  let best = segment(text,low);
  while (low < high) {
    const mid = Math.ceil((low+high)/2);
    const next = segment(text,mid);
    if (Buffer.byteLength(next) <= bytes) { best = next; low = mid; }
    else high = mid-1;
  }
  return best;
}
