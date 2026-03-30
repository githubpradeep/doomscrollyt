const { app, BrowserWindow, BrowserView, ipcMain, screen, session } = require("electron");
const path = require("path");

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const SHORTS_URL = "https://www.youtube.com/shorts/";
const LAYOUT = {
  outerPadding: 20,
  gap: 14,
  minPaneWidth: 180,
  topInset: 42,
};
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

let mainWindow;
let paneViews = [];
let paneRects = [];
let activePaneIndex = -1;
let currentSeed = Date.now().toString(36);
let currentCount = 1;
let requestedCount = null;
let hoverTimer;
const ACTIVE_VOLUME = 0.9;
const CONSOLE_EVENT_PREFIX = "__SHORTS_WALL_EVENT__:";

function computeZoomFactor(rect) {
  const widthFactor = rect.width / 390;
  const heightFactor = rect.height / 844;
  return Math.max(0.38, Math.min(1, Math.min(widthFactor, heightFactor)));
}

function applyPaneViewport(view, rect) {
  view.webContents.setUserAgent(MOBILE_UA);
  view.webContents.setZoomFactor(computeZoomFactor(rect));
}

function emitPaneNavigation(view, direction) {
  if (!view || view.webContents.isDestroyed()) {
    return;
  }

  view.webContents.focus();
  const keyCode = direction > 0 ? "Down" : "Up";

  view.webContents.sendInputEvent({ type: "keyDown", keyCode });
  view.webContents.sendInputEvent({ type: "keyUp", keyCode });
}

function emitWallNavigation(direction) {
  paneViews.forEach(({ view }) => {
    emitPaneNavigation(view, direction);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1080,
    minHeight: 760,
    backgroundColor: "#060606",
    autoHideMenuBar: true,
    title: "Shorts Wall",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.webContents.on("did-finish-load", async () => {
    await rebuildPaneViews();
  });
  mainWindow.on("resize", async () => {
    await rebuildPaneViews();
  });
  mainWindow.on("closed", () => {
    stopHoverTracking();
    destroyPaneViews();
    mainWindow = null;
  });
}

function destroyPaneViews() {
  if (mainWindow) {
    paneViews.forEach(({ view }) => {
      try {
        mainWindow.removeBrowserView(view);
      } catch (error) {
        // Ignore detach errors during teardown.
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.destroy();
      }
    });
  }

  paneViews = [];
  paneRects = [];
  activePaneIndex = -1;
  mainWindow?.webContents.send("wall:active-pane", -1);
}

async function rebuildPaneViews() {
  if (!mainWindow) {
    return;
  }

  const layout = computeGridLayout(requestedCount);
  if (!layout.rects.length) {
    return;
  }

  destroyPaneViews();
  paneRects = layout.rects;
  currentCount = layout.count;
  requestedCount = layout.count;

  for (let index = 0; index < layout.rects.length; index += 1) {
    const view = new BrowserView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        partition: `persist:shorts-wall-${currentSeed}-${index}`,
      },
    });

    paneViews.push({ index, view });
    mainWindow.addBrowserView(view);
    view.setBackgroundColor("#000000");
    view.setBounds(layout.rects[index]);
    applyPaneViewport(view, layout.rects[index]);
    view.webContents.loadURL(SHORTS_URL);

    view.webContents.on("dom-ready", () => {
      applyPaneTweaks(view);
      syncPaneState(index);
    });
    view.webContents.on("console-message", (_event, _level, message) => {
      if (!message.startsWith(CONSOLE_EVENT_PREFIX)) {
        return;
      }

      const eventName = message.slice(CONSOLE_EVENT_PREFIX.length);
      if (eventName === "ended" || eventName === "next") {
        emitPaneNavigation(view, 1);
      }
      if (eventName === "previous") {
        emitPaneNavigation(view, -1);
      }
      if (eventName === "wall-next") {
        emitWallNavigation(1);
      }
      if (eventName === "wall-previous") {
        emitWallNavigation(-1);
      }
    });
  }

  startHoverTracking();
}

function computeMaximizedLayout(usableWidth, usableHeight) {
  const maxColumns = Math.max(1, Math.floor((usableWidth + LAYOUT.gap) / (LAYOUT.minPaneWidth + LAYOUT.gap)));

  let best = {
    count: 1,
    columns: 1,
    rows: 1,
    tileWidth: usableWidth,
    tileHeight: Math.floor((usableWidth * 16) / 9),
  };

  for (let columns = 1; columns <= maxColumns; columns += 1) {
    const tileWidth = Math.floor((usableWidth - LAYOUT.gap * (columns - 1)) / columns);
    if (tileWidth < LAYOUT.minPaneWidth) {
      continue;
    }

    const tileHeight = Math.floor((tileWidth * 16) / 9);
    const rows = Math.max(1, Math.floor((usableHeight + LAYOUT.gap) / (tileHeight + LAYOUT.gap)));
    const count = columns * rows;

    if (count > best.count || (count === best.count && tileWidth > best.tileWidth)) {
      best = { count, columns, rows, tileWidth, tileHeight };
    }
  }

  return best;
}

function computeRequestedLayout(usableWidth, usableHeight, targetCount) {
  let best = null;

  for (let columns = 1; columns <= targetCount; columns += 1) {
    const rows = Math.ceil(targetCount / columns);
    const widthByColumns = Math.floor((usableWidth - LAYOUT.gap * (columns - 1)) / columns);
    const heightBudget = Math.floor((usableHeight - LAYOUT.gap * (rows - 1)) / rows);
    const tileWidth = Math.min(widthByColumns, Math.floor((heightBudget * 9) / 16));
    const tileHeight = Math.floor((tileWidth * 16) / 9);
    const totalHeight = rows * tileHeight + (rows - 1) * LAYOUT.gap;

    if (tileWidth < LAYOUT.minPaneWidth || totalHeight > usableHeight) {
      continue;
    }

    if (!best || tileWidth > best.tileWidth) {
      best = {
        count: targetCount,
        columns,
        rows,
        tileWidth,
        tileHeight,
      };
    }
  }

  return best;
}

function computeGridLayout(targetCount) {
  if (!mainWindow) {
    return { count: 0, rects: [] };
  }

  const [contentWidth, contentHeight] = mainWindow.getContentSize();
  const usableWidth = Math.max(320, contentWidth - LAYOUT.outerPadding * 2);
  const usableHeight = Math.max(320, contentHeight - LAYOUT.outerPadding * 2 - LAYOUT.topInset);
  const maximized = computeMaximizedLayout(usableWidth, usableHeight);
  const clampedCount = Math.max(1, Math.min(targetCount || maximized.count, maximized.count));
  const best = computeRequestedLayout(usableWidth, usableHeight, clampedCount) || maximized;

  const rowWidth = best.columns * best.tileWidth + (best.columns - 1) * LAYOUT.gap;
  const totalHeight = best.rows * best.tileHeight + (best.rows - 1) * LAYOUT.gap;
  const startX = LAYOUT.outerPadding + Math.max(0, Math.floor((usableWidth - rowWidth) / 2));
  const startY =
    LAYOUT.outerPadding +
    LAYOUT.topInset +
    Math.max(0, Math.floor((usableHeight - totalHeight) / 2));

  const rects = [];
  for (let index = 0; index < best.count; index += 1) {
    const col = index % best.columns;
    const row = Math.floor(index / best.columns);
    rects.push({
      x: startX + col * (best.tileWidth + LAYOUT.gap),
      y: startY + row * (best.tileHeight + LAYOUT.gap),
      width: best.tileWidth,
      height: best.tileHeight,
    });
  }

  return { ...best, rects };
}

function applyPaneTweaks(view) {
  view.webContents.executeJavaScript(
    `
      (() => {
        if (!window.__shortsWall) {
          window.__shortsWall = {
            active: false,
            volume: ${ACTIVE_VOLUME},
            lastScrollAt: 0,
            heartbeatId: null,
            media: null,
          };
        }

        const state = window.__shortsWall;

        const applyStyles = () => {
          const styleId = "shorts-wall-style";
          if (document.getElementById(styleId)) {
            return;
          }

          const style = document.createElement("style");
          style.id = styleId;
          style.textContent = \`
            ytd-mini-guide-renderer,
            ytd-guide-renderer,
            ytd-masthead,
            tp-yt-app-drawer,
            #header,
            #guide,
            #masthead-container,
            #comments,
            #meta,
            #actions,
            #menu,
            #navigation-button,
            #related,
            .ytp-chrome-top,
            .ytp-watermark {
              display: none !important;
            }

            html, body, ytd-app {
              background: #000 !important;
            }
          \`;
          document.head.appendChild(style);
        };

        const syncMedia = () => {
          const media = document.querySelector("video");
          if (!media) {
            return;
          }

          if (state.media !== media) {
            state.media = media;
            media.loop = false;
            media.removeAttribute("loop");
            media.addEventListener("ended", () => {
              console.debug("${CONSOLE_EVENT_PREFIX}ended");
            });
            media.addEventListener("pause", () => {
              if (state.active) {
                setTimeout(() => {
                  media.play().catch(() => {});
                }, 80);
              }
            });
          }

          const muteButton =
            document.querySelector(".ytp-mute-button") ||
            document.querySelector("button[aria-keyshortcuts='m']");
          const playButton =
            document.querySelector(".ytp-play-button") ||
            document.querySelector("button[aria-keyshortcuts='k']");

          media.defaultMuted = !state.active;
          media.muted = !state.active;
          media.volume = state.active ? state.volume : 0;
          media.playsInline = true;
          media.play().catch(() => {});

          if (state.active && media.muted && muteButton) {
            muteButton.click();
            media.muted = false;
          }

          if (state.active && media.paused && playButton) {
            playButton.click();
          }
        };

        const advanceShort = (direction) => {
          const now = Date.now();
          if (now - state.lastScrollAt < 280) {
            return;
          }

          state.lastScrollAt = now;
          console.debug("${CONSOLE_EVENT_PREFIX}" + (direction > 0 ? "next" : "previous"));
        };

        window.__shortsWallSetState = (nextState) => {
          Object.assign(state, nextState);
          syncMedia();
        };

        window.__shortsWallAdvance = advanceShort;

        if (!window.__shortsWallWheelInstalled) {
          window.__shortsWallWheelInstalled = true;
          document.addEventListener(
            "wheel",
            (event) => {
              if (!state.active || Math.abs(event.deltaY) < 18) {
                return;
              }

              event.preventDefault();
              console.debug(
                "${CONSOLE_EVENT_PREFIX}" + (event.deltaY > 0 ? "wall-next" : "wall-previous"),
              );
            },
            { passive: false, capture: true },
          );
        }

        applyStyles();
        syncMedia();
        if (!state.heartbeatId) {
          state.heartbeatId = window.setInterval(() => {
            syncMedia();
          }, 1000);
        }
        new MutationObserver(() => {
          applyStyles();
          syncMedia();
        }).observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      })();
    `,
    true,
  ).catch(() => {});
}

function syncPaneState(index) {
  const pane = paneViews.find((entry) => entry.index === index);
  if (!pane) {
    return;
  }

  const active = index === activePaneIndex;
  pane.view.webContents.executeJavaScript(
    `
      window.__shortsWallSetState?.({
        active: ${active ? "true" : "false"},
        volume: ${ACTIVE_VOLUME},
      });
      if (${active ? "true" : "false"}) {
        window.focus();
        document.body?.focus?.();
        document.querySelector("video")?.focus?.();
      }
    `,
    true,
  ).catch(() => {});
}

function setActivePane(index) {
  if (index === activePaneIndex) {
    return;
  }

  activePaneIndex = index;
  paneViews.forEach(({ index: paneIndex }) => {
    syncPaneState(paneIndex);
  });
  const activePane = paneViews.find((entry) => entry.index === index);
  activePane?.view.webContents.focus();
  mainWindow?.webContents.send("wall:active-pane", index);
}

function clearActivePane() {
  if (activePaneIndex === -1) {
    return;
  }

  activePaneIndex = -1;
  paneViews.forEach(({ index }) => {
    syncPaneState(index);
  });
  mainWindow?.webContents.send("wall:active-pane", -1);
}

function startHoverTracking() {
  stopHoverTracking();

  hoverTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !paneRects.length) {
      return;
    }

    const cursor = screen.getCursorScreenPoint();
    const contentBounds = mainWindow.getContentBounds();
    const local = {
      x: cursor.x - contentBounds.x,
      y: cursor.y - contentBounds.y,
    };

    const hoveredIndex = paneRects.findIndex(
      (rect) =>
        local.x >= rect.x &&
        local.x <= rect.x + rect.width &&
        local.y >= rect.y &&
        local.y <= rect.y + rect.height,
    );

    if (hoveredIndex === -1) {
      clearActivePane();
      return;
    }

    setActivePane(hoveredIndex);
  }, 120);
}

function stopHoverTracking() {
  if (hoverTimer) {
    clearInterval(hoverTimer);
    hoverTimer = null;
  }
}

app.whenReady().then(() => {
  const partition = session.fromPartition("persist:shorts-wall-bootstrap");
  partition.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

ipcMain.handle("wall:configure", async (_event, config) => {
  if (Number.isFinite(config?.count)) {
    requestedCount = Math.max(1, Math.floor(config.count));
  }
  if (config?.seed) {
    currentSeed = String(config.seed);
  }
  await rebuildPaneViews();
  return { ok: true, count: currentCount };
});

app.on("window-all-closed", () => {
  stopHoverTracking();
  destroyPaneViews();
  if (process.platform !== "darwin") {
    app.quit();
  }
});
