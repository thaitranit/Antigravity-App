'use strict';

/**
 * Classifies Antigravity tool calls into risk levels and extracts concise
 * display fields suitable for a small mobile Screen (iPhone 6).
 */

var HIGH_RISK_CMD_PATTERNS = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive|--force)/i,
  /\bremove-item\b.*(-recurse|-force)/i,
  /\bdel\s+\/[sfq]/i,
  /\brmdir\s+\/s/i,
  /\bformat\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bgit\s+(push\s+.*--force|push\s+-f|reset\s+--hard|clean\s+-[a-z]*f)/i,
  /\b(drop\s+table|drop\s+database|truncate\s+table)\b/i,
  /\b(shutdown|restart-computer|stop-computer|taskkill\s+\/f)\b/i,
  /\b(reg\s+delete|netsh|bcdedit|diskpart)\b/i,
  /\bcurl\b.*\|\s*(sh|bash|powershell|iex)/i,
  /\biex\b|\binvoke-expression\b/i,
  /\bBypassSandbox\b/i
];

var READ_ONLY_TOOLS = {
  read_file: true,
  list_resources: true,
  read_resource: true,
  search_web: true,
  update_steps: true
};

/**
 * Extracts a normalized command prefix for session-level allowlisting.
 * @param {string} toolName
 * @param {object} args
 * @returns {string}
 */
function getSessionRuleKey(toolName, args) {
  var name = String(toolName || 'unknown');
  if (name === 'run_command' && args && typeof args.CommandLine === 'string') {
    var trimmed = args.CommandLine.trim();
    var firstToken = trimmed.split(/\s+/)[0] || '';
    if (firstToken) {
      return name + ':' + firstToken.toLowerCase();
    }
  }
  return name;
}

/**
 * Evaluates a PreToolUse payload and produces risk + concise preview metadata.
 * @param {object} payload
 * @returns {{toolName: string, risk: 'HIGH'|'MEDIUM'|'LOW', title: string, detail: string, ruleKey: string, bypassSandbox: boolean}}
 */
function classifyToolCall(payload) {
  var toolCall = (payload && payload.toolCall) || {};
  var toolName = String(toolCall.name || 'unknown');
  var args = (toolCall.args && typeof toolCall.args === 'object') ? toolCall.args : {};
  var ruleKey = getSessionRuleKey(toolName, args);

  if (toolName === 'run_command') {
    var cmd = String(args.CommandLine || '');
    var bypassSandbox = Boolean(args.BypassSandbox);
    var isHigh = bypassSandbox || HIGH_RISK_CMD_PATTERNS.some(function (re) {
      return re.test(cmd);
    });
    return {
      toolName: toolName,
      risk: isHigh ? 'HIGH' : 'MEDIUM',
      title: bypassSandbox ? 'Run Command (Outside Sandbox)' : 'Run Shell Command',
      detail: cmd || '(empty command)',
      ruleKey: ruleKey,
      bypassSandbox: bypassSandbox
    };
  }

  if (toolName === 'write_file' || toolName === 'edit_file') {
    var filePath = String(args.Path || args.path || '(unknown path)');
    var isOverwrite = Boolean(args.Overwrite);
    var isSystemOrConfig = /([\\/]\.gemini[\\/]|[\\/]\.ssh[\\/]|system32|\/etc\/|hosts$)/i.test(filePath);
    return {
      toolName: toolName,
      risk: isSystemOrConfig ? 'HIGH' : 'MEDIUM',
      title: toolName === 'write_file' ? (isOverwrite ? 'Overwrite File' : 'Write File') : 'Edit File',
      detail: filePath,
      ruleKey: ruleKey,
      bypassSandbox: false
    };
  }

  if (toolName === 'call_mcp_tool') {
    var server = String(args.ServerName || 'mcp');
    var mcpTool = String(args.ToolName || 'tool');
    var isDestructiveMcp = /(delete|drop|remove|destroy|rm|kill|exec)/i.test(mcpTool);
    return {
      toolName: toolName,
      risk: isDestructiveMcp ? 'HIGH' : 'MEDIUM',
      title: 'MCP: ' + server + ' / ' + mcpTool,
      detail: JSON.stringify(args.Arguments || {}),
      ruleKey: toolName + ':' + server + '/' + mcpTool,
      bypassSandbox: false
    };
  }

  if (toolName === 'swarm' || toolName === 'invoke_subagent') {
    var summary = toolName === 'swarm'
      ? ('action=' + String(args.action || '') + ' name=' + String(args.name || ''))
      : (String(args.Role || args.TypeName || 'subagent') + ': ' + String(args.Prompt || '').slice(0, 120));
    return {
      toolName: toolName,
      risk: args.action === 'kill' ? 'HIGH' : 'MEDIUM',
      title: toolName === 'swarm' ? 'Swarm Action' : 'Invoke Subagent',
      detail: summary,
      ruleKey: ruleKey,
      bypassSandbox: false
    };
  }

  if (READ_ONLY_TOOLS[toolName]) {
    return {
      toolName: toolName,
      risk: 'LOW',
      title: 'Read / Info: ' + toolName,
      detail: String(args.Path || args.query || args.ServerName || ''),
      ruleKey: ruleKey,
      bypassSandbox: false
    };
  }

  return {
    toolName: toolName,
    risk: 'MEDIUM',
    title: 'Tool: ' + toolName,
    detail: JSON.stringify(args).slice(0, 220),
    ruleKey: ruleKey,
    bypassSandbox: false
  };
}

module.exports = {
  classifyToolCall: classifyToolCall,
  getSessionRuleKey: getSessionRuleKey
};
