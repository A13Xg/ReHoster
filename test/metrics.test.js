'use strict';

const { setupEnv } = require('./helpers');

setupEnv();

const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/config/db');
const metricsService = require('../src/services/metricsService');

test('timeseries returns recent samples and excludes old ones', () => {
  const insert = db.prepare(
    "INSERT INTO system_metrics (timestamp, cpu_percent, mem_used_mb, mem_total_mb, disk_used_gb, disk_total_gb) VALUES (datetime('now', ?), ?, 100, 1000, 1, 10)"
  );
  insert.run('-10 minutes', 11);
  insert.run('-2 hours', 22);

  const hour = metricsService.getMetricsTimeseries(3600);
  assert.deepEqual(hour.cpu, [11]);

  const day = metricsService.getMetricsTimeseries(24 * 3600);
  assert.deepEqual(day.cpu, [22, 11]);
});

test('timeseries tolerates junk ranges', () => {
  assert.ok(Array.isArray(metricsService.getMetricsTimeseries('abc').cpu));
  assert.ok(Array.isArray(metricsService.getMetricsTimeseries(-5).cpu));
});

test('collectSystemMetrics stores a sane sample', async () => {
  const sample = await metricsService.collectSystemMetrics();
  assert.ok(sample.cpuPercent >= 0 && sample.cpuPercent <= 100);
  assert.ok(sample.memTotalMb > 0);
});
