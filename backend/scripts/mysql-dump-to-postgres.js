#!/usr/bin/env node
// Converts a mysqldump of the `craiova` database into a PostgreSQL script:
// the PostgreSQL schema below, followed by every INSERT from the dump, with
// MySQL quoting/escaping rewritten and id sequences advanced after each insert.
//
// Usage:
//   node scripts/mysql-dump-to-postgres.js <mysql-dump.sql> > <postgres.sql>
//
// Used once to produce backend/init.sql and to move the live data off MySQL:
//   mysqldump --no-create-info --skip-extended-insert -h <host> -P <port> -u <user> -p <db> > live.sql
//   node scripts/mysql-dump-to-postgres.js live.sql > live.pg.sql
//   psql "<postgres connection uri>" -f live.pg.sql

const fs = require("fs");

const SCHEMA = `DROP TABLE IF EXISTS event_translations, events, local_businesses, place_translations, places, restaurants, reviews, scrape_runs;

CREATE TABLE event_translations (
  id SERIAL PRIMARY KEY,
  event_id integer,
  language varchar(5),
  location varchar(255),
  title varchar(255),
  description text,
  details varchar(255)
);

CREATE TABLE events (
  id SERIAL PRIMARY KEY,
  event_date timestamp NOT NULL,
  event_time time,
  category varchar(50),
  is_popular smallint NOT NULL DEFAULT 0,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE local_businesses (
  id SERIAL PRIMARY KEY,
  name varchar(255) NOT NULL,
  distance_m integer NOT NULL,
  category varchar(100) NOT NULL,
  google_maps_url varchar(500) NOT NULL,
  is_24_7 smallint NOT NULL DEFAULT 0
);

CREATE TABLE place_translations (
  id SERIAL PRIMARY KEY,
  place_id integer,
  language varchar(5),
  name varchar(255),
  description text
);

CREATE TABLE places (
  id SERIAL PRIMARY KEY,
  distance_m integer,
  google_maps_url varchar(500),
  latitude numeric(10,8),
  longitude numeric(11,8),
  image varchar(255),
  created_at timestamp DEFAULT CURRENT_TIMESTAMP,
  show_on_homepage smallint NOT NULL DEFAULT 0
);

CREATE TABLE restaurants (
  id SERIAL PRIMARY KEY,
  name varchar(255) NOT NULL,
  distance_m integer NOT NULL,
  google_maps_url varchar(500) NOT NULL,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP,
  rating numeric(2,1),
  category varchar(50),
  recommended smallint NOT NULL DEFAULT 0
);

CREATE TABLE reviews (
  id SERIAL PRIMARY KEY,
  name varchar(255),
  country varchar(255),
  score real,
  positive text,
  negative text,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP,
  scrape_run_id integer
);

CREATE TABLE scrape_runs (
  id SERIAL PRIMARY KEY,
  score_number real,
  score_text varchar(100),
  reviews_text varchar(100),
  created_at timestamp DEFAULT CURRENT_TIMESTAMP
);
`;

const MYSQL_ESCAPES = {
  0: "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a",
  "\\": "\\", "'": "'", '"': '"',
};

// Splits the dump into top-level statements, rewriting each MySQL string
// literal as a standard PostgreSQL one ('' for quotes, no backslash escapes)
// and each `identifier` as "identifier".
function convertStatements(dump) {
  const statements = [];
  let current = "";
  let i = 0;

  while (i < dump.length) {
    const ch = dump[i];

    if (ch === "'") {
      let value = "";
      i++;
      while (i < dump.length) {
        const c = dump[i];
        if (c === "\\") {
          const next = dump[i + 1];
          value += next in MYSQL_ESCAPES ? MYSQL_ESCAPES[next] : "\\" + next;
          i += 2;
        } else if (c === "'" && dump[i + 1] === "'") {
          value += "'";
          i += 2;
        } else if (c === "'") {
          i++;
          break;
        } else {
          value += c;
          i++;
        }
      }
      current += "'" + value.replace(/'/g, "''") + "'";
    } else if (ch === "`") {
      const end = dump.indexOf("`", i + 1);
      current += '"' + dump.slice(i + 1, end) + '"';
      i = end + 1;
    } else if (ch === "-" && dump[i + 1] === "-" && current.trim() === "") {
      i = dump.indexOf("\n", i);
      if (i === -1) i = dump.length;
    } else if (ch === "/" && dump[i + 1] === "*") {
      i = dump.indexOf("*/", i) + 2;
      if (dump[i] === ";") i++;
    } else if (ch === ";") {
      statements.push(current.trim());
      current = "";
      i++;
    } else {
      current += ch;
      i++;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

// Keeps INSERT, UPDATE and DELETE statements (rewritten for PostgreSQL) and
// drops the rest: mysqldump's DDL, LOCK TABLES, SET NAMES and so on.
function convertInsert(statement) {
  if (/^(UPDATE|DELETE)\s/i.test(statement)) return `${statement};`;

  const match = statement.match(/^INSERT INTO "([a-z_0-9]+)"/i);
  if (!match) return null;
  const table = match[1];

  const sql = statement.replace(
    /\s+ON DUPLICATE KEY UPDATE\s+([\s\S]*)$/i,
    (_, assignments) =>
      "\nON CONFLICT (id) DO UPDATE SET\n  " +
      assignments.replace(/VALUES\(("[a-z_0-9]+")\)/gi, "EXCLUDED.$1").trim()
  );

  // PostgreSQL sequences do not follow explicitly inserted ids (MySQL's
  // AUTO_INCREMENT does), so move the sequence past the highest id each time.
  const setval =
    `SELECT setval(pg_get_serial_sequence('${table}', 'id'), ` +
    `COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false);`;

  return `${sql};\n${setval}`;
}

function convertInserts(dump) {
  return convertStatements(dump)
    .map(convertInsert)
    .filter(Boolean);
}

function convertDump(dump) {
  const inserts = convertInserts(dump);

  return [
    "-- PostgreSQL schema and data for the craiova database.",
    "-- Generated from a mysqldump by backend/scripts/mysql-dump-to-postgres.js.",
    "",
    "SET client_encoding = 'UTF8';",
    "",
    SCHEMA,
    ...inserts.map((sql) => sql + "\n"),
  ].join("\n");
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node scripts/mysql-dump-to-postgres.js <mysql-dump.sql>");
    process.exit(1);
  }
  process.stdout.write(convertDump(fs.readFileSync(file, "utf8")));
}

module.exports = { convertDump, convertInserts };
