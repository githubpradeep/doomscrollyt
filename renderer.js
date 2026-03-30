const wall = document.querySelector("#wall");
const countSlider = document.querySelector("#countSlider");
const countValue = document.querySelector("#countValue");

const LAYOUT = {
  outerPadding: 20,
  gap: 14,
  minPaneWidth: 180,
  topInset: 42,
};

let activePaneIndex = -1;
let requestedCount = null;

window.shortsApp.onActivePaneChange((index) => {
  activePaneIndex = index;
  reflectActivePane();
});

window.addEventListener("resize", () => {
  renderWall();
});

countSlider.addEventListener("input", () => {
  requestedCount = Number(countSlider.value);
  renderWall();
});

renderWall();

function renderWall() {
  const maxLayout = computeMaximizedLayout(window.innerWidth, window.innerHeight);
  const maxCount = Math.max(1, maxLayout.count);

  if (requestedCount === null) {
    requestedCount = maxCount;
  }

  requestedCount = Math.max(1, Math.min(requestedCount, maxCount));

  countSlider.max = String(maxCount);
  countSlider.value = String(requestedCount);
  countValue.textContent = `${requestedCount} / ${maxCount}`;

  const layout = computeRequestedLayout(window.innerWidth, window.innerHeight, requestedCount);

  wall.innerHTML = "";
  wall.style.gridTemplateColumns = `repeat(${layout.columns}, ${layout.tileWidth}px)`;

  const fragment = document.createDocumentFragment();
  for (let index = 0; index < layout.count; index += 1) {
    const card = document.createElement("article");
    card.className = "tile";
    card.dataset.index = String(index);
    card.innerHTML = `
      <div class="player-frame">
        <div class="pane-placeholder"></div>
      </div>
    `;
    fragment.appendChild(card);
  }

  wall.appendChild(fragment);

  window.shortsApp
    .configureWall({
      count: requestedCount,
    })
    .then(() => {
      reflectActivePane();
    });
}

function getUsableSpace(width, height) {
  return {
    usableWidth: Math.max(320, width - LAYOUT.outerPadding * 2),
    usableHeight: Math.max(320, height - LAYOUT.outerPadding * 2 - LAYOUT.topInset),
  };
}

function computeMaximizedLayout(width, height) {
  const { usableWidth, usableHeight } = getUsableSpace(width, height);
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

function computeRequestedLayout(width, height, targetCount) {
  const { usableWidth, usableHeight } = getUsableSpace(width, height);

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

  return best || computeMaximizedLayout(width, height);
}

function reflectActivePane() {
  document.querySelectorAll(".tile").forEach((tile) => {
    tile.classList.toggle("active", Number(tile.dataset.index) === activePaneIndex);
  });
}
