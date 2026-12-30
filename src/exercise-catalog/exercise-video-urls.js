/**
 * B32-P10 — canonical exercise video URLs.
 *
 * The single video source in the repo is the 111-entry exercise catalog
 * (`data/settings/exercises_catalog.json`, mirrored to
 * `src/data/exercises-catalog.json`): every entry carries a real YouTube
 * `video_url` / `video_id`. The engine never attached those URLs to the
 * exercises it serves, so the plan PDF showed zero video links (C43).
 *
 * This module resolves a video URL for an exercise code from that catalog.
 * Codes that exist in NO catalog (the 9 V1 passthrough codes, e.g.
 * LAT_PULLDOWN) resolve to "" — a missing video is reported as missing,
 * never invented, and never borrowed from a look-alike exercise.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Same file preference as the swap registry (settings first, src fallback).
const CATALOG_PATHS = [
  path.resolve(__dirname, "../../data/settings/exercises_catalog.json"),
  path.resolve(__dirname, "../../src/data/exercises-catalog.json"),
];

let videoByCode = null;

// Short V1 template codes for a movement the catalog holds under its cable name.
const SAME_MOVEMENT_ALIASES = Object.freeze({
  FACE_PULL: "CABLE_FACE_PULL",
  TRICEPS_ROPE_PUSHDOWN: "CABLE_TRICEPS_ROPE_PUSHDOWN",
});

function loadVideoMap() {
  if (videoByCode) return videoByCode;
  videoByCode = new Map();
  for (const catalogPath of CATALOG_PATHS) {
    try {
      if (!fs.existsSync(catalogPath)) continue;
      const entries = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const url = entry.video_url
          || (entry.video_id ? `https://www.youtube.com/watch?v=${entry.video_id}` : "");
        if (!url) continue;
        const keys = [
          entry.id,
          entry.code,
          ...(Array.isArray(entry.aliases) ? entry.aliases : []),
        ];
        for (const key of keys) {
          if (!key) continue;
          const norm = String(key).toUpperCase().trim();
          if (norm && !videoByCode.has(norm)) videoByCode.set(norm, url);
        }
      }
      break; // first readable catalog wins
    } catch (err) {
      console.error("[exercise-video-urls] exercise catalog unreadable:", err.message);
    }
  }
  return videoByCode;
}

/**
 * Returns the catalog YouTube URL for an exercise code, or "" when the
 * exercise has no video in any catalog. Never invents a link.
 */
export function resolveExerciseVideoUrl(code) {
  if (!code) return "";
  const norm = String(code).toUpperCase().trim().replace(/[-\s]+/g, "_");
  return loadVideoMap().get(norm) || loadVideoMap().get(SAME_MOVEMENT_ALIASES[norm]) || "";
}
