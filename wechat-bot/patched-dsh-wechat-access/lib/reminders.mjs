/**
 * 微信会话里的定时提醒。
 *
 * 插件原来没有提醒工具；这里的提醒由 runtime 每 60 秒检查一次、到点直接
 * 用 this.send 发到目标会话，不走模型。记录落在 dataDir/reminders.json，
 * 重启后继续有效。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** 解析模型给的时间。支持 Unix 秒/毫秒、HH:mm、YYYY-MM-DD HH:mm[:ss] 和 ISO 8601。 */
export function parseReminderTime(value, nowMs = Date.now()) {
  if (value === undefined || value === null) return NaN;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e11 ? value : value * 1000;
  }
  const s = String(value).trim();
  if (!s) return NaN;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? n : n * 1000;
  }
  const hm = s.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const d = new Date(nowMs);
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    let t = d.getTime();
    if (!Number.isFinite(t)) return NaN;
    if (t <= nowMs) t += 86400000;
    return t;
  }
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (ymd) {
    const d = new Date(
      Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]),
      Number(ymd[4]), Number(ymd[5]), Number(ymd[6] ?? 0), 0,
    );
    const t = d.getTime();
    const valid = Number.isFinite(t)
      && d.getFullYear() === Number(ymd[1])
      && d.getMonth() === Number(ymd[2]) - 1
      && d.getDate() === Number(ymd[3]);
    return valid ? t : NaN;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
}

export function formatLocalTime(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export class ReminderStore {
  constructor({ dataDir, logger = console } = {}) {
    this.file = join(dataDir, 'reminders.json');
    this.logger = logger;
    this.items = [];
    this.loaded = false;
  }

  async init() {
    if (this.loaded) return;
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8'));
      this.items = Array.isArray(raw?.items)
        ? raw.items.filter((x) => x && x.id && Number.isFinite(Number(x.at)))
          .map((x) => ({ ...x, at: Number(x.at) }))
        : [];
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.('提醒数据读取失败：' + String(error?.message ?? error));
      this.items = [];
    }
    this.loaded = true;
  }

  async save() {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: 1, items: this.items }, null, 2), 'utf8');
    await rename(tmp, this.file);
  }

  list(scope = null) {
    const items = scope
      ? this.items.filter((x) => x.kind === scope.kind && x.peerId === scope.peerId)
      : this.items;
    return items.slice().sort((a, b) => a.at - b.at);
  }

  due(now = Date.now()) {
    return this.items.filter((x) => x.at <= now).sort((a, b) => a.at - b.at);
  }

  async add({ kind, peerId, text, at, repeat = 'none' }) {
    const item = {
      id: `rem_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      kind, peerId, text, at, repeat,
      createdAt: Date.now(),
    };
    this.items.push(item);
    await this.save();
    return item;
  }

  async cancel(id, scope = null) {
    const index = this.items.findIndex((x) => x.id === id
      && (!scope || (x.kind === scope.kind && x.peerId === scope.peerId)));
    if (index < 0) return false;
    this.items.splice(index, 1);
    await this.save();
    return true;
  }

  async complete(item, now = Date.now()) {
    const index = this.items.findIndex((x) => x.id === item.id);
    if (index < 0) return;
    if (item.repeat === 'daily' || item.repeat === 'weekly') {
      const step = item.repeat === 'weekly' ? 7 * 86400000 : 86400000;
      let next = Number(item.at) + step;
      while (next <= now) next += step;
      this.items[index] = { ...this.items[index], at: next };
    } else {
      this.items.splice(index, 1);
    }
    await this.save();
  }
}
