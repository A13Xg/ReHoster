'use strict';

const fs = require('fs');
const os = require('os');
const { runCommand } = require('../utils/shell');
const db = require('../config/db');

function readProcMeminfo() {
  try {
    const content = fs.readFileSync('/proc/meminfo', 'utf8');
    const lines = content.split('\n');
    const get = (key) => {
      const line = lines.find((l) => l.startsWith(key + ':'));
      if (!line) return 0;
      return parseInt(line.split(/\s+/)[1], 10) || 0;
    };
    const totalKb = get('MemTotal');
    const availKb = get('MemAvailable');
    return { memTotalMb: Math.round(totalKb / 1024), memUsedMb: Math.round((totalKb - availKb) / 1024) };
  } catch {
    // Non-Linux hosts (e.g. macOS): fall back to Node's view of memory.
    const totalMb = Math.round(os.totalmem() / 1024 / 1024);
    const freeMb = Math.round(os.freemem() / 1024 / 1024);
    return { memTotalMb: totalMb, memUsedMb: totalMb - freeMb };
  }
}

/**
 * Approximate CPU utilisation (0-100) from the 1-minute load average,
 * normalised by the number of logical CPUs.
 */
function readCpuPercent() {
  const load = os.loadavg()[0] || 0;
  const cpuCount = (os.cpus() || []).length || 1;
  return Math.max(0, Math.min(100, Math.round((load / cpuCount) * 100)));
}

async function getDiskUsage() {
  try {
    // POSIX output format (-P, 1K blocks) works with both GNU (Linux) and BSD (macOS) df.
    const result = await runCommand('df', ['-Pk', '/'], { timeout: 5000 });
    const lines = result.stdout.trim().split('\n');
    if (lines.length < 2) return { diskUsedGb: 0, diskTotalGb: 0 };
    const parts = lines[lines.length - 1].trim().split(/\s+/);
    const totalKb = parseInt(parts[1], 10) || 0;
    const usedKb = parseInt(parts[2], 10) || 0;
    const toGb = (kb) => Math.round((kb / 1024 / 1024) * 10) / 10;
    return { diskUsedGb: toGb(usedKb), diskTotalGb: toGb(totalKb) };
  } catch { return { diskUsedGb: 0, diskTotalGb: 0 }; }
}

async function collectSystemMetrics() {
  const { memTotalMb, memUsedMb } = readProcMeminfo();
  const cpuPercent = readCpuPercent();
  const { diskUsedGb, diskTotalGb } = await getDiskUsage();
  db.prepare('INSERT INTO system_metrics (timestamp, cpu_percent, mem_used_mb, mem_total_mb, disk_used_gb, disk_total_gb) VALUES (CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)').run(cpuPercent, memUsedMb, memTotalMb, diskUsedGb, diskTotalGb);
  db.prepare("DELETE FROM system_metrics WHERE timestamp < datetime('now', '-7 days')").run();
  return { cpuPercent, memUsedMb, memTotalMb, diskUsedGb, diskTotalGb };
}

function getMetricsSummary() {
  const systemMetrics = db.prepare("SELECT * FROM system_metrics WHERE app_id IS NULL ORDER BY timestamp DESC LIMIT 60").all();
  const appMetrics = db.prepare("SELECT app_id, AVG(cpu_percent) as avg_cpu, AVG(mem_used_mb) as avg_mem FROM system_metrics WHERE app_id IS NOT NULL AND timestamp > datetime('now', '-1 hour') GROUP BY app_id").all();
  return { systemMetrics, appMetrics };
}

const MAX_TIMESERIES_SECONDS = 7 * 24 * 60 * 60; // metrics are retained for 7 days

function getMetricsTimeseries(secondsBack = 3600) {
  let seconds = Math.round(Number(secondsBack));
  if (!Number.isFinite(seconds) || seconds <= 0) seconds = 3600;
  seconds = Math.min(seconds, MAX_TIMESERIES_SECONDS);
  // NB: SQLite modifiers need a space between the number and the unit
  // ("-3600 seconds"); "-3600seconds" silently evaluates to NULL.
  const metrics = db.prepare(`
    SELECT 
      strftime('%Y-%m-%dT%H:%M:%S', timestamp) as time,
      timestamp,
      cpu_percent,
      mem_used_mb,
      mem_total_mb,
      disk_used_gb,
      disk_total_gb
    FROM system_metrics 
    WHERE app_id IS NULL 
      AND timestamp > datetime('now', ?)
    ORDER BY timestamp ASC
  `).all(`-${seconds} seconds`);
  
  return {
    times: metrics.map(m => m.time),
    timestamps: metrics.map(m => m.timestamp),
    cpu: metrics.map(m => m.cpu_percent),
    memUsed: metrics.map(m => m.mem_used_mb),
    memTotal: metrics.length > 0 ? metrics[0].mem_total_mb : 0,
    diskUsed: metrics.map(m => m.disk_used_gb),
    diskTotal: metrics.length > 0 ? metrics[0].disk_total_gb : 0,
  };
}

module.exports = { collectSystemMetrics, getMetricsSummary, getMetricsTimeseries };
