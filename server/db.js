// SQLite 数据库（Node 内置 node:sqlite），负责建表、连接与简单查询封装
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const DATA_DIR = process.env.SITE_DATA_DIR || join(__dirname, 'data')
export const DB_PATH = process.env.SITE_DB_PATH || join(DATA_DIR, 'site.db')

mkdirSync(DATA_DIR, { recursive: true })

export const db = new DatabaseSync(DB_PATH)
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      crew TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS project_profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      short_name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      contractor TEXT NOT NULL DEFAULT '',
      supervisor TEXT NOT NULL DEFAULT '',
      manager TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL DEFAULT '',
      planned_days INTEGER NOT NULL DEFAULT 273,
      status TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS progress (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      overall INTEGER NOT NULL DEFAULT 0,
      plan_days INTEGER NOT NULL DEFAULT 273,
      days_done INTEGER NOT NULL DEFAULT 0,
      node TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS buildings (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      floors_done INTEGER NOT NULL,
      floors_total INTEGER NOT NULL,
      pct INTEGER NOT NULL,
      stage TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#4fd8c4',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS workers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      crew TEXT NOT NULL,
      role TEXT NOT NULL,
      zone_key TEXT NOT NULL,
      zone_label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '在岗',
      status_since TEXT
    );

    CREATE TABLE IF NOT EXISTS devices (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      zone TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL DEFAULT 1,
      risks TEXT NOT NULL,
      measures TEXT NOT NULL,
      notes TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS risk_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      risk_type TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      operator_id INTEGER,
      operator_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS broadcast_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      kind TEXT NOT NULL,
      risk_type TEXT,
      text TEXT NOT NULL,
      operator_id INTEGER,
      operator_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      temp_c REAL,
      humidity REAL,
      pm25 REAL,
      noise_db REAL,
      wind_ms REAL,
      power_kw REAL,
      workers_onsite INTEGER,
      source TEXT NOT NULL DEFAULT 'sim'
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry (ts);

    CREATE TABLE IF NOT EXISTS alarm_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      metric TEXT NOT NULL,
      value REAL NOT NULL,
      unit TEXT NOT NULL,
      level TEXT NOT NULL,
      threshold REAL NOT NULL,
      message TEXT NOT NULL,
      zone TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled')),
      handled_by TEXT,
      handled_at TEXT,
      note TEXT
    );

    CREATE TABLE IF NOT EXISTS sim_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

export function nowIso() {
  return new Date().toISOString()
}

export function addAudit(user, action, detail) {
  db.prepare(
    'INSERT INTO audit_logs (ts, user_id, user_name, action, detail) VALUES (?, ?, ?, ?, ?)'
  ).run(nowIso(), user?.id ?? null, user?.displayName || user?.display_name || '系统', action, detail)
}

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM sim_settings WHERE key = ?').get(key)
  return row ? row.value : fallback
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO sim_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value))
}

export function isSeeded() {
  const row = db.prepare('SELECT COUNT(*) AS n FROM users').get()
  return (row?.n ?? 0) > 0
}
