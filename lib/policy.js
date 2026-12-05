'use strict';

function summarizeLifecycleEvent(payload) {
  var eventName = String((payload && payload.hookEventName) || 'Event');
  var toolName = payload && payload.toolCall && payload.toolCall.name;
  var summary = eventName;
  if (eventName === 'PostToolUse' && toolName) {
    summary = (payload.error ? 'Failed: ' : 'Done: ') + toolName;
  } else if (eventName === 'Stop') {
    summary = 'Agent Stopped (' + String(payload.terminationReason || 'DONE') + ')';
  } else if (eventName === 'SessionStart') {
    summary = 'Session Started';
  }
  return {
    kind: 'hook',
    hookEventName: eventName,
    title: summary,
    detail: payload && payload.error ? String(payload.error) : String((payload && payload.lastUserInput) || '').slice(0, 120),
    risk: (payload && payload.error) ? 'HIGH' : 'LOW'
  };
}

/**
 * Evaluates whether a PreToolUse call can be immediately decided by mode/session rules.
 * Returns null when interactive Deck approval is required.
 */
function evaluateImmediatePolicy(mode, sessionAllowRules, classified) {
  if (mode === 'LOCKED') {
    return {
      decision: 'deny',
      reason: 'Blocked by Antigravity Deck Kill Switch (LOCKED mode).',
      activityReason: 'Kill Switch LOCKED'
    };
  }
  if (mode === 'AUTO') {
    return {
      decision: 'allow',
      activityReason: 'AUTO mode'
    };
  }
  if (classified.risk !== 'HIGH' && sessionAllowRules && sessionAllowRules[classified.ruleKey]) {
    return {
      decision: 'allow',
      activityReason: 'Session rule: ' + classified.ruleKey
    };
  }
  if (mode === 'GUARD' && classified.risk === 'LOW') {
    return {
      decision: 'allow',
      activityReason: 'GUARD low-risk auto-allow'
    };
  }
  return null;
}

module.exports = {
  summarizeLifecycleEvent: summarizeLifecycleEvent,
  evaluateImmediatePolicy: evaluateImmediatePolicy
};
