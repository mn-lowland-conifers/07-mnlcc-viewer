# MNLCC Viewer

MNLCC Viewer is a web map application for viewing and querying spatial prediction products from
the Minnesota Lowland Carbon Conifer (MNLCC) project.

It displays Google Earth Engine image assets through a FastAPI backend and a Leaflet frontend.
It supports dynamic layer loading, satellite and OpenStreetMap basemaps, a layer panel with
per-layer visibility, opacity and draw order (▲/▼), browser geolocation, legends, and click-to-query raster values. Architecture mirrors the sibling
`askdb-viewer` project (Alaska Soil Data Bank).

**Live:** [maps.mnlowlandconifercarbon.org](https://maps.mnlowlandconifercarbon.org)
(Cloudflare Pages, backed by a FastAPI service on Cloud Run).

## Current Capabilities

- FastAPI backend
- Leaflet frontend
- Google Earth Engine tile serving
- Dynamic layer catalog from `backend/layers.json`
- Continuous and categorical legends, one per visible layer, in the bottom-left corner
- Disclaimer shown on every page load (model predictions, scale of use, masked areas)
- OpenStreetMap and satellite basemaps
- Locate-me button with GPS marker and accuracy circle
- Click-to-query raster value popup

## Current Layers

Source data: 7 Cloud Optimized GeoTIFFs from `gs://mn-lowland-conifer-covars`, ingested as GEE
assets under `projects/ee-jeli0026/assets/mn_lowland_conifer_v20260916/` (all `COMPLETED` — see
`_ancillary/claude-chat-16SEP2026.md` for the ingest process and status history).

Active (shown in the app):

- Land Cover Mask v1 (09NOV2026) — `landcover_mask`, listed first (so drawn on top by default),
  on by default: 1 water (steel blue), 2 urban/developed (dark grey), 3 mining/extraction
  (magenta), 4 agriculture (sea green) — agriculture shown only where it overlaps
  `peat_extent_mask` (`class_mask_layers` in `layers.json`); 0 is transparent. Not self-masked
  (`skip_landcover_mask`).
- Peatland Probability (LGBM) — `prob_lgbm`
- Predicted Peat Depth — `depth`, shown in 4 bins (`bins` in `layers.json`): 40–100, 100–200,
  200–300, 300+ cm; < 40 cm is transparent. Click-query still returns the raw depth.
- Predicted Peat Extent (≥36.2% probability) — `peat_extent_mask`, a toggleable reference overlay
  derived from `prob_lgbm`
- Belowground Carbon Stock (Full Profile) — `carbon_belowground_fullstock` (viridis palette)
- gSSURGO Histosol (percent of map unit) — `ssurgo_histosol_pct` (viridis, 0–100 %)

Defined but currently disabled (`"enabled": false` in `layers.json` — configs kept for later
reactivation, not deleted):

- Peat Composition — Fibric % / Hemic % / Sapric % / Mineral % — `comp_fibric`, `comp_hemic`,
  `comp_sapric`, `comp_mineral`
- NLCD Open Water — `water_mask`

Every layer's display name has `MNLCCv1-0_16SEP2026` appended (product version tag).

All raw data layers are automatically masked wherever the project landcover mask
(`landcover-mask-v1-09NOV2026`) is water (1), urban/developed (2) or mining/extraction (3), fully
transparent rather than a solid color. Agriculture (4) is deliberately *not* masked. This is
unconditional, not a toggle, and replaced the earlier USGS NLCD 2021 exclusion (09NOV2026). `peat_extent_mask` and `water_mask` above are separate opt-in
reference overlays for showing predicted extent / water boundaries explicitly.

`depth` and `carbon_belowground_fullstock` are clipped to `peat_extent_mask` at every zoom, and
`prob_lgbm` is clipped to it only when zoomed out (web-map zoom ≤ 11), so all three show the same
footprint at statewide views instead of depth/carbon looking far more extensive.

All layers are also masked (fully transparent) over tribal lands, using the dissolved polygon
asset `projects/ee-jeli0026/assets/tribal-lands-mask-dissolved-23SEP2026`. The polygons are drawn
as a thin dark-grey outline with transparent fill by a silent `tribal_outline` overlay — served
via `GET /outlines`, not listed in `/layers`, so it has no legend entry, layer-control toggle, or
click-query behavior.

All layers are additionally clipped to the prediction domain: data is shown only inside the polygon
asset `projects/ee-jeli0026/assets/mn-lowland-conifer-lta-mask-21OCT2026` and is fully transparent
outside it. Like the tribal mask, this is unconditional (no toggle) and has no outline overlay.

Color ramps for `prob_lgbm` and `depth` match Nic's preferred vis params from his trial GEE
scripts (`probability_viewer.txt`, `depth_viewer.txt`, now in `x-example/`).

The visualization ranges (`vis.min`/`vis.max`) for `prob_lgbm` (0–99.5 %), `depth` (6–456 cm) and
`carbon_belowground_fullstock` (33–253 kgC/m²) were set from the actual min/max of
the visible 30 m pixels — i.e. after every mask (prediction domain, tribal lands, NLCD exclusions,
and the peat-extent `mask_layer` for depth/carbon). Computed 2026-10-21 with `ee.Reducer.minMax()`
over a 50 km grid covering the domain (a single domain-wide `reduceRegion` times out). Recompute if
the assets or masks change.

Carbon was then narrowed to 45–130 kgC/m² (≈ 1st–99th percentile; 99% of visible pixels fall in
that range), so viridis spans its full range instead of only the bottom ~40%. Depth and carbon
legends show "+" on the max label (`clamp_max`).

## Repository Structure

```text
07-mnlcc-viewer/
backend/
  app.py
  layers.py
  layers.json
  config.py
  requirements.txt
  Dockerfile
  .dockerignore

frontend/
  index.html
  app.js
  style.css
  config.js

docs/
  architecture.md
  deployment.md

_ancillary/
  CLAUDE.md
  claude-chat-16SEP2026.md

x-example/            # askdb-viewer reference copy (not part of this app)

README.md
.gitignore
```

## Backend

The backend is a FastAPI application.

Main responsibilities:

- authenticate with Earth Engine
- read layer definitions from `layers.json`
- generate Earth Engine tile URLs
- query pixel values
- expose a stable REST API to the frontend

Run locally:

```bash
cd backend
source .venv/bin/activate
uvicorn app:app --reload
```

Backend endpoints:

```text
GET /
GET /health
GET /layers
GET /outlines
GET /tiles/{layer_id}
GET /value/{layer_id}?lat={lat}&lon={lon}
```

## Frontend

The frontend is a static Leaflet application.

Run locally:

```bash
cd frontend
python3 -m http.server 5500
```

Open `http://127.0.0.1:5500`.

The frontend reads available layers from `http://127.0.0.1:8000/layers`. New layers can usually
be added by editing `backend/layers.json`, without changing frontend code.

## Layer Configuration

Map layers are configured in `backend/layers.json`. Four layer types are supported: `gee_image`
(a direct Earth Engine image asset — automatically masked to exclude landcover-mask water,
urban/developed and mining/extraction pixels, tribal lands, and everything outside the
prediction domain, plus nodata masking, valid min/max masking, value scaling/offset,
self-masking, and an optional `mask_layer` that clips it to another layer's footprint),
`threshold_binary` (binarizes another configured layer), `nlcd_water` (a standalone open-water
reference layer, unaffected by the landcover auto-masking but still masked to tribal lands and the
domain), and `tribal_outline` (the silent outline overlay). See `docs/architecture.md` for details.

## Deployment

Live at `maps.mnlowlandconifercarbon.org` via Cloud Run (backend) + Cloudflare Pages (frontend).
See `docs/deployment.md` for the full setup and checklist.

## Planned Next Steps

- Tune `carbon_belowground_fullstock` vis range against real data
- Add observation/comment submission
- Add Postgres/PostGIS support
- Add authentication for expert validation
