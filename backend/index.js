const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json());

// ✅ POOL corect pentru Docker
const ssl = process.env.DB_SSL_CA
  ? { ca: process.env.DB_SSL_CA }
  : process.env.DB_SSL === "true"
  ? { rejectUnauthorized: false }
  : undefined;

const db = new Pool({
  host: process.env.DB_HOST || "db",
  port: process.env.DB_PORT || 5432,
  user: process.env.DB_USER || "user",
  password: process.env.DB_PASSWORD || "userpass",
  database: process.env.DB_NAME || "craiova",
  max: 10,
  ssl
});

// An idle pooled connection dropped by the server must not crash the API.
db.on("error", (err) => {
  console.error("Unexpected DB error:", err.message);
});

// ✔ optional: test conexiune simplu
db.query("SELECT 1", (err) => {
  if (err) {
    console.error("DB not ready:", err.message);
  } else {
    console.log("Connected to PostgreSQL (pool ready)");
  }
});

// GET places
app.get("/places", (req, res) => {
  const lang = req.query.lang || "ro";

  const sql = `
    SELECT
      p.id,
      p.distance_m,
      p.google_maps_url,
      p.image,
      p.show_on_homepage,
      pt.name,
      pt.description
    FROM places p
    INNER JOIN place_translations pt
      ON pt.id = (
        SELECT id FROM place_translations
        WHERE place_id = p.id AND language IN ($1, 'en')
        ORDER BY language = $1 DESC
        LIMIT 1
      )
    ORDER BY p.distance_m ASC
  `;

  // Falls back to the English translation when the requested language is missing.
  db.query(sql, [lang], (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results.rows);
  });
});

// GET events
app.get("/events", (req, res) => {
  const lang = req.query.lang || "ro";

  const sql = `
    SELECT
      e.id,
      e.event_date,
      e.event_time,
      e.category,
      e.is_popular,
      et.location,
      et.title,
      et.description,
      et.details
    FROM events e
    INNER JOIN event_translations et
      ON et.id = (
        SELECT id FROM event_translations
        WHERE event_id = e.id AND language IN ($1, 'en')
        ORDER BY language = $1 DESC
        LIMIT 1
      )
    ORDER BY e.event_date ASC, e.event_time ASC NULLS FIRST
  `;

  // Falls back to the English translation when the requested language is missing.
  db.query(sql, [lang], (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results.rows);
  });
});

// GET restaurants
app.get("/restaurants", (req, res) => {
  const sql = `
    SELECT id, name, distance_m, google_maps_url, rating, category, recommended
    FROM restaurants
    ORDER BY distance_m ASC
  `;

  db.query(sql, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results.rows);
  });
});

// GET local_businesses
app.get("/local-businesses", (req, res) => {
  const sql = `
    SELECT id, name, distance_m, category, google_maps_url, is_24_7 
    FROM local_businesses
    ORDER BY distance_m ASC
  `;

  db.query(sql, (err, results) => {
    if (err) return res.status(500).json(err);
    res.json(results.rows);
  });
});

// GET reviews
app.get("/reviews", (req, res) => {
  const sqlRun = `
    SELECT id, score_number, score_text, reviews_text
    FROM scrape_runs
    ORDER BY id DESC
    LIMIT 1
  `;

  db.query(sqlRun, (err, runResult) => {
    if (err) return res.status(500).json(err);

    if (!runResult.rows.length) {
      return res.json({ overallScore: null });
    }

    const run = runResult.rows[0];

    const overallScore = {
      scoreNumber: run.score_number,
      scoreText: run.score_text,
      reviewsText: run.reviews_text,
    };

    res.json({ overallScore });
  });
});

// server start
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Backend running on ${PORT}`);
});
