'use strict';

var os = require('os');

var prevCpuSnapshot = takeCpuSnapshot();

function takeCpuSnapshot() {
  var cpus = os.cpus();
  var idle = 0;
  var total = 0;
  for (var i = 0; i < cpus.length; i++) {
    var times = cpus[i].times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle: idle, total: total };
}

/**
 * Returns CPU usage percentage (0-100), memory stats, and local IPv4 addresses.
 */
function getSystemStats() {
  var current = takeCpuSnapshot();
  var totalDiff = current.total - prevCpuSnapshot.total;
  var idleDiff = current.idle - prevCpuSnapshot.idle;
  prevCpuSnapshot = current;

  var cpuPercent = totalDiff > 0 ? Math.round(((totalDiff - idleDiff) / totalDiff) * 100) : 0;
  cpuPercent = Math.max(0, Math.min(100, cpuPercent));

  var totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  var freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  var usedMemMb = totalMemMb - freeMemMb;
  var memPercent = totalMemMb > 0 ? Math.round((usedMemMb / totalMemMb) * 100) : 0;

  return {
    hostname: os.hostname(),
    cpuPercent: cpuPercent,
    usedMemMb: usedMemMb,
    totalMemMb: totalMemMb,
    memPercent: memPercent,
    uptimeSec: Math.round(os.uptime())
  };
}

function getLocalIPv4List() {
  var nets = os.networkInterfaces();
  var results = [];
  var names = Object.keys(nets);
  for (var i = 0; i < names.length; i++) {
    var ifaceName = names[i];
    var addrs = nets[ifaceName] || [];
    for (var j = 0; j < addrs.length; j++) {
      var addr = addrs[j];
      if (addr.family === 'IPv4' && !addr.internal) {
        results.push({ iface: ifaceName, address: addr.address });
      }
    }
  }
  return results;
}

module.exports = {
  getSystemStats: getSystemStats,
  getLocalIPv4List: getLocalIPv4List
};
