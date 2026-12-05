'use strict';

var runner = require('./runner');
var gitTools = require('./git-tools');
var desktop = require('./desktop');

/**
 * Unified local PC action dispatcher used by both standalone `server.js` and
 * `agent.js` (via Relay RPC).
 */
function createPcActionHandler(getConfig, rootDir) {
  var cachedModels = null;
  var cachedModelsAt = 0;

  return function executeAction(action, params) {
    var config = typeof getConfig === 'function' ? getConfig() : getConfig;
    var p = params || {};
    var agyExe = (config && config.agyExecutable) || 'agy';

    if (action === 'conversations.list') {
      return runner.listConversations(agyExe).then(function (items) {
        return { conversations: items };
      });
    }

    if (action === 'models.list') {
      if (!p.refresh && cachedModels && (Date.now() - cachedModelsAt) < 300000) {
        return Promise.resolve({ models: cachedModels });
      }
      return runner.listModels(agyExe).then(function (models) {
        cachedModels = models;
        cachedModelsAt = Date.now();
        return { models: models };
      });
    }

    if (action === 'git.status') {
      var cwdStatus = gitTools.resolveWorkspaceCwd(config, rootDir, p.workspaceId);
      return gitTools.getGitSummary(cwdStatus);
    }

    if (action === 'git.diff') {
      var cwdDiff = gitTools.resolveWorkspaceCwd(config, rootDir, p.workspaceId);
      return gitTools.getFileDiff(cwdDiff, p.filePath);
    }

    if (action === 'git.accept') {
      var cwdAcc = gitTools.resolveWorkspaceCwd(config, rootDir, p.workspaceId);
      return gitTools.acceptChanges(cwdAcc, {
        filePath: p.filePath,
        commitMessage: p.commitMessage
      });
    }

    if (action === 'git.reject') {
      var cwdRej = gitTools.resolveWorkspaceCwd(config, rootDir, p.workspaceId);
      return gitTools.rejectChanges(cwdRej, { filePath: p.filePath });
    }

    if (action === 'screen.capture') {
      return desktop.captureScreen({
        maxWidth: p.maxWidth,
        quality: p.quality
      });
    }

    if (action === 'screen.click') {
      return desktop.clickScreen(p.rx, p.ry);
    }

    if (action === 'screen.key') {
      return desktop.sendKey(p.key);
    }

    if (action === 'screen.type') {
      return desktop.sendText(p.text, Boolean(p.enter));
    }

    return Promise.reject(new Error('Unknown PC action: ' + String(action)));
  };
}

module.exports = {
  createPcActionHandler: createPcActionHandler
};
