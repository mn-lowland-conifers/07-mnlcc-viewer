const API_BASE = window.MNLCC_CONFIG.API_BASE;

let layerMetadata = {};
let activeLayerId = null;

const geeLayers = {};

// Draw order of the overlay layers: first = drawn on top. Starts in
// layers.json order and is changed with the ▲/▼ buttons in the layer panel.
let layerOrder = [];

let userLocationMarker = null;
let userAccuracyCircle = null;

// -----------------------------
// Base layers
// -----------------------------

// zIndex 0 keeps basemaps under every overlay (overlays use 1..N in the
// same tile pane).
const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  zIndex: 0,
  attribution: "&copy; OpenStreetMap contributors"
});

const esriImagery = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    zIndex: 0,
    attribution:
      "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community"
  }
);

const map = L.map("map", {
  center: [46.5, -93.5],
  zoom: 6,
  layers: [osm]
});

const baseMaps = {
  "OpenStreetMap": osm,
  "Satellite imagery": esriImagery
};

// Basemap switcher only; overlays live in the custom layer panel below.
L.control.layers(baseMaps, {}, { collapsed: false }).addTo(map);

// -----------------------------
// Layer loading
// -----------------------------

async function loadLayers() {
  const response = await fetch(`${API_BASE}/layers`);
  layerMetadata = await response.json();

  const layerIds = Object.keys(layerMetadata);

  await Promise.all(layerIds.map(registerGeeLayer));

  layerOrder = layerIds.filter((layerId) => geeLayers[layerId]);

  let defaultLayerIds = layerOrder.filter(
    (layerId) => layerMetadata[layerId].default_visible
  );

  if (defaultLayerIds.length === 0 && layerOrder.length > 0) {
    defaultLayerIds = [layerOrder[0]];
  }

  for (const layerId of defaultLayerIds) {
    geeLayers[layerId].addTo(map);
  }

  applyLayerOrder();

  // Default active layer: the topmost visible one that isn't the
  // landcover mask (querying the mask is rarely what people want).
  const preferred =
    defaultLayerIds.find((layerId) => layerId !== "landcover_mask") ??
    defaultLayerIds[0];

  setActiveLayer(preferred);
}

async function registerGeeLayer(layerId) {
  const layer = layerMetadata[layerId];

  let response;
  try {
    response = await fetch(`${API_BASE}/tiles/${layerId}`);
  } catch (error) {
    console.error(`Could not load layer: ${layerId}`, error);
    return;
  }

  if (!response.ok) {
    console.error(`Could not load layer: ${layerId}`);
    return;
  }

  const data = await response.json();

  geeLayers[layerId] = L.tileLayer(data.tile_url, {
    opacity: layer.opacity ?? 0.75,
    attribution: "Google Earth Engine"
  });
}

// Silent outline overlays (e.g. tribal lands): always drawn, above the data
// layers, but not in the layer panel, legend, or click-to-query.
async function loadOutlines() {
  let outlines;
  try {
    const response = await fetch(`${API_BASE}/outlines`);
    if (!response.ok) {
      console.error("Could not load outline overlays");
      return;
    }
    outlines = await response.json();
  } catch (error) {
    console.error("Could not load outline overlays", error);
    return;
  }

  map.createPane("outlines");
  const pane = map.getPane("outlines");
  pane.style.zIndex = 250;
  pane.style.pointerEvents = "none";

  for (const tileUrl of Object.values(outlines)) {
    L.tileLayer(tileUrl, { pane: "outlines", attribution: "Google Earth Engine" }).addTo(map);
  }
}

function visibleLayerIds() {
  return layerOrder.filter((layerId) => map.hasLayer(geeLayers[layerId]));
}

function applyLayerOrder() {
  const n = layerOrder.length;
  layerOrder.forEach((layerId, index) => {
    geeLayers[layerId].setZIndex(n - index);
  });

  renderLayerPanel();
  renderLegends();
}

function setActiveLayer(layerId) {
  activeLayerId = layerId && geeLayers[layerId] ? layerId : null;
  renderLayerPanel();
  renderLegends();
}

function setLayerVisible(layerId, visible) {
  const geeLayer = geeLayers[layerId];

  if (visible) {
    geeLayer.addTo(map);
    setActiveLayer(layerId);
    return;
  }

  map.removeLayer(geeLayer);

  if (layerId === activeLayerId) {
    setActiveLayer(visibleLayerIds()[0] ?? null);
  } else {
    renderLayerPanel();
    renderLegends();
  }
}

function moveLayer(layerId, delta) {
  const from = layerOrder.indexOf(layerId);
  const to = from + delta;

  if (from < 0 || to < 0 || to >= layerOrder.length) {
    return;
  }

  layerOrder.splice(from, 1);
  layerOrder.splice(to, 0, layerId);
  applyLayerOrder();
}

// -----------------------------
// Layer panel
// -----------------------------

// One row per overlay, in draw order (top row = drawn on top): visibility
// checkbox, name (click to make it the click-to-query layer), ▲/▼ to
// reorder, and its own opacity slider.

const layerPanel = L.control({ position: "topright" });

layerPanel.onAdd = function () {
  const div = L.DomUtil.create("div", "layer-panel");
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);

  div.addEventListener("change", function (e) {
    const row = e.target.closest("[data-layer-id]");
    if (row && e.target.classList.contains("layer-toggle")) {
      setLayerVisible(row.dataset.layerId, e.target.checked);
    }
  });

  div.addEventListener("input", function (e) {
    const row = e.target.closest("[data-layer-id]");
    if (row && e.target.classList.contains("layer-opacity")) {
      const value = Number(e.target.value);
      geeLayers[row.dataset.layerId].setOpacity(value);
      row.querySelector(".layer-opacity-value").textContent =
        `${Math.round(value * 100)}%`;
    }
  });

  div.addEventListener("click", function (e) {
    if (e.target.closest(".layer-panel-toggle")) {
      div.classList.toggle("collapsed");
      return;
    }

    const row = e.target.closest("[data-layer-id]");
    if (!row) {
      return;
    }

    const layerId = row.dataset.layerId;

    if (e.target.closest(".layer-up")) {
      moveLayer(layerId, -1);
    } else if (e.target.closest(".layer-down")) {
      moveLayer(layerId, 1);
    } else if (e.target.closest(".layer-name")) {
      if (!map.hasLayer(geeLayers[layerId])) {
        setLayerVisible(layerId, true);
      } else {
        setActiveLayer(layerId);
      }
    }
  });

  return div;
};

layerPanel.addTo(map);

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}

function renderLayerPanel() {
  const container = layerPanel.getContainer();

  if (!container) {
    return;
  }

  const collapsed = container.classList.contains("collapsed");

  const rows = layerOrder
    .map((layerId, index) => {
      const layer = layerMetadata[layerId];
      const geeLayer = geeLayers[layerId];
      const visible = map.hasLayer(geeLayer);
      const opacity = geeLayer.options.opacity ?? 0.75;
      const classes = [
        "layer-row",
        visible ? "" : "layer-hidden",
        layerId === activeLayerId ? "layer-active" : ""
      ].join(" ");

      return `
        <div class="${classes}" data-layer-id="${layerId}">
          <div class="layer-row-top">
            <input class="layer-toggle" type="checkbox" ${visible ? "checked" : ""}
              aria-label="Show ${escapeHtml(layer.name)}">
            <button type="button" class="layer-name"
              title="Click to query this layer when clicking the map">${escapeHtml(layer.name)}</button>
            <span class="layer-move">
              <button type="button" class="layer-up" title="Move up (draw above)"
                ${index === 0 ? "disabled" : ""}>▲</button>
              <button type="button" class="layer-down" title="Move down (draw below)"
                ${index === layerOrder.length - 1 ? "disabled" : ""}>▼</button>
            </span>
          </div>
          <label class="layer-row-opacity">
            <span>Opacity</span>
            <input class="layer-opacity" type="range" min="0" max="1" step="0.05"
              value="${opacity}" ${visible ? "" : "disabled"}>
            <span class="layer-opacity-value">${Math.round(opacity * 100)}%</span>
          </label>
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <button type="button" class="layer-panel-toggle"
      title="Show / hide layer list">Layers ${collapsed ? "▸" : "▾"}</button>
    <div class="layer-panel-body">
      <div class="layer-panel-hint">Top of list draws on top. Click a name to query it.</div>
      ${rows}
    </div>
  `;
}

// -----------------------------
// Legend
// -----------------------------

// One legend control listing every visible layer, in draw order. The active
// layer (target of click-to-query) is highlighted.

const legendControl = L.control({ position: "bottomright" });

legendControl.onAdd = function () {
  const div = L.DomUtil.create("div", "legend-stack");
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);
  return div;
};

legendControl.addTo(map);

function legendHtml(layerId) {
  const layer = layerMetadata[layerId];
  const activeClass = layerId === activeLayerId ? " legend-active" : "";

  if (layer.legend_type === "categorical" && layer.classes?.length > 0) {
    const rows = layer.classes
      .map((cls) => {
        return `
          <div class="legend-row">
            <span class="legend-swatch" style="background:#${cls.color};"></span>
            <span>${cls.label}</span>
          </div>
        `;
      })
      .join("");

    return `
      <div class="legend${activeClass}">
        <div class="legend-title">${layer.name}</div>
        ${rows}
      </div>
    `;
  }

  const vis = layer.vis;
  const palette = vis.palette;
  const unit = layer.unit || "";

  const gradient = palette
    .map((color, index) => {
      const pct = (index / (palette.length - 1)) * 100;
      return `#${color} ${pct}%`;
    })
    .join(", ");

  const maxLabel = layer.clamp_max ? `${vis.max}+` : `${vis.max}`;

  return `
    <div class="legend${activeClass}">
      <div class="legend-title">${layer.name}</div>
      <div class="legend-gradient" style="background: linear-gradient(to right, ${gradient});"></div>
      <div class="legend-labels">
        <span>${vis.min}${unit}</span>
        <span>${maxLabel}${unit}</span>
      </div>
    </div>
  `;
}

function renderLegends() {
  const container = legendControl.getContainer();

  if (!container) {
    return;
  }

  const visibleIds = visibleLayerIds();

  container.innerHTML = visibleIds.map(legendHtml).join("");
  container.style.display = visibleIds.length > 0 ? "" : "none";
}

// -----------------------------
// Locate me control
// -----------------------------

function locateMe() {
  map.locate({
    setView: true,
    maxZoom: 14,
    enableHighAccuracy: true
  });
}

const LocateControl = L.Control.extend({
  options: {
    position: "topleft"
  },

  onAdd: function () {
    const button = L.DomUtil.create("button", "locate-button");
    button.innerHTML = "📍 Locate me";
    button.title = "Zoom to my current location";

    L.DomEvent.on(button, "click", function (e) {
      L.DomEvent.stopPropagation(e);
      locateMe();
    });

    return button;
  }
});

map.addControl(new LocateControl());

map.on("locationfound", function (e) {
  if (userLocationMarker) {
    map.removeLayer(userLocationMarker);
  }

  if (userAccuracyCircle) {
    map.removeLayer(userAccuracyCircle);
  }

  userLocationMarker = L.marker(e.latlng)
    .addTo(map)
    .bindPopup(
      `You are here<br>
       Lat: ${e.latlng.lat.toFixed(5)}<br>
       Lon: ${e.latlng.lng.toFixed(5)}<br>
       Accuracy: ${Math.round(e.accuracy)} m`
    )
    .openPopup();

  userAccuracyCircle = L.circle(e.latlng, {
    radius: e.accuracy
  }).addTo(map);
});

map.on("locationerror", function (e) {
  alert("Location unavailable: " + e.message);
});

// -----------------------------
// Click-to-query
// -----------------------------

function formatQueriedValue(rawValue, layer, unit) {
  if (rawValue === null || rawValue === undefined) {
    return "No data";
  }

  const numericValue = Number(rawValue);

  // Binned layers (e.g. depth): the query returns the raw value, so show it
  // along with the bin it falls in.
  const isBinned = layer.classes?.some((cls) => cls.min !== undefined);

  if (isBinned && Number.isFinite(numericValue)) {
    const bin = layer.classes.find(
      (cls) =>
        numericValue >= cls.min &&
        (cls.max === undefined || numericValue < cls.max)
    );
    const text = `${numericValue.toFixed(1)}${unit}`;
    return bin ? `${text} (${bin.label})` : text;
  }

  if (layer.legend_type === "categorical") {
    const match = layer.classes?.find(
      (cls) => Number(cls.value) === numericValue
    );

    if (match) {
      return `${numericValue}: ${match.label}`;
    }

    return `${numericValue}`;
  }

  if (Number.isFinite(numericValue)) {
    return `${numericValue.toFixed(1)}${unit}`;
  }

  return `${rawValue}${unit}`;
}

map.on("click", async function (e) {
  const lat = e.latlng.lat;
  const lon = e.latlng.lng;

  if (!activeLayerId) {
    L.popup()
      .setLatLng(e.latlng)
      .setContent("No active model layer selected.")
      .openOn(map);
    return;
  }

  const layer = layerMetadata[activeLayerId];

  const popup = L.popup()
    .setLatLng(e.latlng)
    .setContent("Querying model value...")
    .openOn(map);

  try {
    const response = await fetch(
      `${API_BASE}/value/${activeLayerId}?lat=${lat}&lon=${lon}`
    );

    const data = await response.json();

    const valueObj = data.value || {};
    const bandNames = Object.keys(valueObj);

    let valueText = "No data";

    if (bandNames.length > 0) {
      const rawValue = valueObj[bandNames[0]];
      const unit = data.unit || layer.unit || "";
      valueText = formatQueriedValue(rawValue, layer, unit);
    }

    popup.setContent(`
      <strong>${layer.name}</strong><br>
      Value: ${valueText}<br>
      Lat: ${lat.toFixed(5)}<br>
      Lon: ${lon.toFixed(5)}
    `);

  } catch (error) {
    popup.setContent(`
      <strong>Error querying value</strong><br>
      ${error}
    `);
  }
});

// -----------------------------
// Disclaimer
// -----------------------------

const disclaimerOverlay = document.getElementById("disclaimer-overlay");
const disclaimerOk = document.getElementById("disclaimer-ok");

if (disclaimerOverlay && disclaimerOk) {
  disclaimerOk.focus();
  disclaimerOk.addEventListener("click", function () {
    disclaimerOverlay.hidden = true;
  });
}

// -----------------------------
// Initialize app
// -----------------------------

loadLayers();
loadOutlines();
