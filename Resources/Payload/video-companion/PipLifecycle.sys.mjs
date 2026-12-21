// Closing a source tab can destroy its actor before the PiP controls run.
// Close the chrome window directly; its normal unload handler still cleans up.
const retiredBrowsers = new WeakSet();
const playerSources = new WeakMap();

export function retire(browser) {
  if (browser) retiredBrowsers.add(browser);
}

export function isRetired(browser) {
  return !browser || retiredBrowsers.has(browser);
}

export function registerPlayerSource(player, browser) {
  if (player && browser) playerSources.set(player, browser);
}

export function getPlayerSource(player, pip) {
  if (!player) return null;
  return playerSources.get(player) || pip?.weakWinToBrowser?.get(player) || null;
}

export function closeOrphanPlayer(player) {
  if (!player || player.closed) return;
  try {
    player.close();
  } catch (e) {
    console.error('[Zen Companion orphan PiP]', e);
  }
}

export function ensurePlayerCanClose(player) {
  if (!player || player.closed) return;
  if (player._zenCompanionCloseSafe) return;
  player._zenCompanionCloseSafe = true;

  const closeSafely = () => {
    if (typeof player.setTimeout === 'function') {
      player.setTimeout(() => {
        if (!player.closed) closeOrphanPlayer(player);
      }, 0);
    } else {
      if (!player.closed) closeOrphanPlayer(player);
    }
  };

  if (typeof player.addEventListener === 'function') {
    player.addEventListener('click', e => {
      if (e.target?.closest?.('#close, #unpip')) {
        closeSafely();
      }
    }, true);

    player.addEventListener('keydown', e => {
      if (((e.key === 'w' || e.key === 'W') && (e.metaKey || e.ctrlKey)) || e.key === 'Escape') {
        closeSafely();
      }
    }, true);
  }
}

export function sourceAlive(browser) {
  try {
    if (!browser?.isConnected || browser.ownerGlobal?.closed) return false;
    if (retiredBrowsers.has(browser)) return false;
    if (browser.browsingContext?.isDiscarded) return false;
    const gb = browser.getTabBrowser?.();
    if (!gb) return false;
    const tab = gb.getTabForBrowser(browser);
    if (!tab || tab.closing || tab.hasAttribute?.('closing')) return false;
    if (gb._removingTabs?.has?.(tab)) return false;
    return true;
  } catch {
    return false;
  }
}

export function createPipLifecycle(w, pip, onSourceClosed = () => {}) {
  const stale = new WeakMap();
  const players = () => [...Services.wm.getEnumerator('Toolkit:PictureInPicture')];
  const source = player => getPlayerSource(player, pip);

  function closeSource(browser) {
    if (!browser) return;
    retire(browser);
    onSourceClosed(browser);
    for (const player of players()) {
      if (source(player) === browser) {
        closeOrphanPlayer(player);
      }
    }
  }

  const tabClose = e => {
    // A tab adopted into another window is not a destroyed video source.
    if (e.detail?.adoptedBy) return;
    closeSource(e.target?.linkedBrowser);
  };

  w.gBrowser?.tabContainer?.addEventListener('TabClose', tabClose, true);

  let origRemoveTab = null;
  if (typeof w.gBrowser?.removeTab === 'function') {
    origRemoveTab = w.gBrowser.removeTab;
    w.gBrowser.removeTab = function(tab, options) {
      if (!options?.adoptedByTab) {
        const b = tab?.linkedBrowser;
        if (b) closeSource(b);
      }
      return origRemoveTab.apply(this, arguments);
    };
  }

  return {
    retire,
    closeSource,
    sweep(now = Date.now()) {
      for (const player of players()) {
        if (player.closed) continue;
        ensurePlayerCanClose(player);
        const browser = source(player);
        if (browser) {
          if (!sourceAlive(browser)) {
            if (retiredBrowsers.has(browser)) {
              onSourceClosed(browser);
              closeOrphanPlayer(player);
              continue;
            }
            if (!stale.has(player)) {
              stale.set(player, now);
              continue;
            }
            if (now - stale.get(player) >= 1500) {
              onSourceClosed(browser);
              closeOrphanPlayer(player);
              continue;
            }
          } else {
            stale.delete(player);
          }
        } else {
          // Native setup registers this map after the window opens.
          // Give opening window a grace period of 1500ms before treating as orphan.
          if (!stale.has(player)) {
            stale.set(player, now);
            continue;
          }
          if (now - stale.get(player) >= 1500) {
            closeOrphanPlayer(player);
          }
        }
      }
    },
    stop() {
      w.gBrowser?.tabContainer?.removeEventListener('TabClose', tabClose, true);
      if (origRemoveTab && w.gBrowser) {
        w.gBrowser.removeTab = origRemoveTab;
      }
    }
  };
}
