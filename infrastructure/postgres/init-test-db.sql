-- Executed by the postgres image only when the data volume is first initialised.
-- Creates a separate database for the backend test suite, so tests never touch dev data.
-- To re-run: docker compose down -v && docker compose up -d db
CREATE DATABASE reflexlab_test;
