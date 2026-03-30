const wall = document.querySelector("#wall");

const LAYOUT = {
  outerPadding: 20,
  gap: 14,
  minPaneWidth: 180,
};

let activePaneIndex = -1;

window.shortsApp.onActivePaneChange((index) => {
  activePaneIndex = index;
  reflectActivePane();
});

window.addEventListener("resize", () => {
  renderWall();
});

renderWall();

function renderWall() {
  const layout = computeGridLayout(window.innerWidth, window.innerHeight);
  wall.innerHTML = "";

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

  wall.style.gridTemplateColumns = `repeat(${layout.columns}, ${layout.tileWidth}px)`;
  wall.appendChild(fragment);

  window.shortsApp
    .configureWall({
      count: layout.count,
      seed: `${Date.now()}`,
    })
    .then(() => {
      reflectActivePane();
    });
}

function computeGridLayout(width, height) {
  const usableWidth = Math.max(320, width - LAYOUT.outerPadding * 2);
  const usableHeight = Math.max(320, height - LAYOUT.outerPadding * 2);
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

function reflectActivePane() {
  document.querySelectorAll(".tile").forEach((tile) => {
    tile.classList.toggle("active", Number(tile.dataset.index) === activePaneIndex);
  });
}
