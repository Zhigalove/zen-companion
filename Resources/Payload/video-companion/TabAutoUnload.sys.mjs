// Gentle idle-tab unloader to prevent multi-day RAM accumulation in Zen.
// Runs every 5 minutes and safely discards inactive, silent http(s) tabs (including pinned bookmarks),
// while preserving active, Essential, split-view, audible, PiP and media-sharing tabs.
const ENABLED_PREF = 'mod.zenliquid.video-companion.enabled';
const MINUTES_PREF = 'mod.zenliquid.tab-unload-minutes';
const DEFAULT_MINUTES = 45;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

let timer = null;

export function shouldUnloadTab(tab, now, idleMs) {
  if (!tab || idleMs <= 0) return false;
  if (tab.selected || tab.closing) return false;
  if (tab.soundPlaying) return false;
  const hasAttr = name => typeof tab.hasAttribute === 'function' && tab.hasAttribute(name);
  if (
    hasAttr('pending') ||
    hasAttr('zen-essential') ||
    hasAttr('zen-split') ||
    hasAttr('pictureinpicture') ||
    hasAttr('sharing') ||
    hasAttr('busy')
  ) {
    return false;
  }
  if (tab.splitView || !tab.linkedPanel) return false;
  const browser = tab.linkedBrowser;
  if (!browser || browser.audioPlaying || browser.docShellIsActive) return false;
  if (typeof browser.hasAttribute === 'function' && browser.hasAttribute('sharing')) return false;
  if (browser.browsingContext?.isDiscarded) return false;
  const spec = browser.currentURI?.spec || '';
  if (!/^https?:\/\//.test(spec)) return false;
  const lastAccessed = Number(tab.lastAccessed || 0);
  if (!lastAccessed || now - lastAccessed < idleMs) return false;
  return true;
}

export function sweepWindow(w, now = Date.now(), idleMs = DEFAULT_MINUTES * 60 * 1000) {
  const gb = w?.gBrowser;
  if (!gb?.tabs || typeof gb.discardBrowser !== 'function') return 0;
  let unloaded = 0;
  for (const tab of gb.tabs) {
    if (!shouldUnloadTab(tab, now, idleMs)) continue;
    try {
      gb.discardBrowser(tab.linkedBrowser);
      unloaded++;
    } catch {}
  }
  return unloaded;
}

function sweepAll() {
  if (!Services.prefs.getBoolPref(ENABLED_PREF, true)) return;
  const minutes = Services.prefs.getIntPref(MINUTES_PREF, DEFAULT_MINUTES);
  if (minutes <= 0) return;
  const idleMs = minutes * 60 * 1000;
  const now = Date.now();
  for (const w of Services.wm.getEnumerator('navigator:browser')) {
    if (!w.closed) sweepWindow(w, now, idleMs);
  }
}

export function startTabAutoUnload() {
  if (timer) return;
  try {
    Services.prefs.getDefaultBranch('').setIntPref(MINUTES_PREF, DEFAULT_MINUTES);
  } catch {}
  timer = Cc['@mozilla.org/timer;1'].createInstance(Ci.nsITimer);
  timer.initWithCallback(sweepAll, SWEEP_INTERVAL_MS, Ci.nsITimer.TYPE_REPEATING_SLACK);
  Services.obs.addObserver(function quit() {
    Services.obs.removeObserver(quit, 'quit-application-granted');
    timer?.cancel();
    timer = null;
  }, 'quit-application-granted');
}
